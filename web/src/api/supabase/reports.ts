import { z } from 'zod'
import { emptyByPaymentMethod, lowStockItems, lowSupplies, type DaySummary } from '@/domain/reports'
import {
  fillDays,
  isValidRange,
  supplyReports,
  unsoldItems,
  valueStock,
  type ReportRange,
  type SalesReport,
} from '@/domain/salesReport'
import { AppError } from '@/lib/errors'
import { EXPORT_MAX_ORDERS, type ItemsApi, type ReportsApi, type SuppliesApi } from '../types'
import {
  callRpc,
  isUuid,
  readQuery,
  requireSignedInRole,
  requireStaffCan,
  type Role,
  type SupabaseApiOptions,
  type TallyboxClient,
} from './client'
import { branchFor } from './branches'
import { ORDER_COLUMNS, orderRow, toOrder } from './orders'

/**
 * The owner's dashboard, sales reports and CSV export on Supabase.
 *
 * The database adds up the orders (owner_dashboard, sales_report), so the
 * browser never reads whole tables. What is true now (low stock, stock value,
 * items that sold nothing, what is left of each supply) comes from the item
 * and supply lists, through the same pure rules the demo uses. A report is
 * for one branch, or for every branch together when none is given.
 */

const money = z.coerce.number()
const count = z.coerce.number()

const daySchema = z.object({
  date_key: z.string(),
  sales: money,
  orders: count,
  voided: count,
  voided_total: money,
  by_payment_method: z.object({ cash: money, bank_transfer: money, card: money }),
})

const itemSalesSchema = z.array(
  z.object({ item_id: z.string(), name: z.string(), quantity: count, sales: money }),
)

const dashboardSchema = z.object({
  today: daySchema,
  yesterday: daySchema,
  top_items_today: itemSalesSchema,
})

const bySchema = z.object({ sales: money, orders: count })

const reportSchema = z.object({
  sales: money,
  orders: count,
  voided: count,
  voided_total: money,
  by_payment_method: z.object({ cash: bySchema, bank_transfer: bySchema, card: bySchema }),
  by_staff: z.array(
    z.object({ staff_id: z.string(), staff_name: z.string(), sales: money, orders: count }),
  ),
  by_branch: z.array(z.object({ branch_id: z.string(), sales: money, orders: count })),
  by_day: z.array(z.object({ date_key: z.string(), sales: money, orders: count })),
  items: itemSalesSchema,
  supply_use: z.array(
    z.object({
      supply_id: z.string(),
      source_item_id: z.string().nullable(),
      source_item_name: z.string().nullable(),
      used: count,
    }),
  ),
})

function toDay(row: z.infer<typeof daySchema>): DaySummary {
  return {
    dateKey: row.date_key,
    sales: row.sales,
    orders: row.orders,
    voided: row.voided,
    voidedTotal: row.voided_total,
    byPaymentMethod: { ...emptyByPaymentMethod(), ...row.by_payment_method },
  }
}

const toItemSales = (rows: z.infer<typeof itemSalesSchema>) =>
  rows.map((row) => ({
    itemId: row.item_id,
    name: row.name,
    quantity: row.quantity,
    sales: row.sales,
  }))

/** PostgREST returns at most 1,000 rows at a time on Supabase. */
const EXPORT_PAGE = 1000

export function createReportsApi(
  client: TallyboxClient,
  options: SupabaseApiOptions,
  stock: { items: ItemsApi; supplies: SuppliesApi },
): ReportsApi {
  const requireRole = (roles: readonly Role[]) => requireSignedInRole(client, roles)
  const rpc = <Name extends Parameters<typeof callRpc>[2], Schema extends z.ZodType>(
    name: Name,
    args: Parameters<typeof callRpc<Name, Schema>>[3],
    schema: Schema,
  ) => callRpc(client, options, name, args, schema)

  async function checkRange(range: ReportRange, branchId: string | null | undefined) {
    await requireRole(['owner', 'staff'])
    if (!isValidRange(range)) throw new AppError('validation')
    if (branchId && !isUuid(branchId)) throw new AppError('not_found')
  }

  const branchArg = (branchId: string | null | undefined) =>
    branchId ? { p_branch_id: branchId } : {}

  /** Each item's and supply's stock added up across every branch. */
  async function stockEverywhere() {
    const rows = z.array(z.object({ id: z.string(), quantity: z.number() }))
    const [itemStock, supplyStock] = await Promise.all([
      readQuery(options, client.from('branch_item_stock').select('id:item_id, quantity'), rows),
      readQuery(options, client.from('branch_supply_stock').select('id:supply_id, quantity'), rows),
    ])
    const total = (entries: z.infer<typeof rows>) => {
      const sums = new Map<string, number>()
      for (const entry of entries) sums.set(entry.id, (sums.get(entry.id) ?? 0) + entry.quantity)
      return sums
    }
    return { items: total(itemStock), supplies: total(supplyStock) }
  }

  return {
    async dashboard(branchId) {
      await requireRole(['owner', 'staff'])
      if (branchId && !isUuid(branchId)) throw new AppError('not_found')
      // A branch this person can't see is not found, before anything else.
      if (branchId) await branchFor(client, options, branchId)
      // Low stock is a branch's: the one asked about, or the main branch for all.
      const [sums, items, supplies] = await Promise.all([
        rpc('owner_dashboard', branchArg(branchId), dashboardSchema),
        stock.items.list(branchId),
        stock.supplies.list(branchId),
      ])
      return {
        today: toDay(sums.today),
        yesterday: toDay(sums.yesterday),
        topItemsToday: toItemSales(sums.top_items_today),
        lowStock: lowStockItems(items),
        lowSupplies: lowSupplies(supplies),
      }
    },

    async summary(range, branchId) {
      await checkRange(range, branchId)
      if (branchId) await branchFor(client, options, branchId)
      // Cost prices are the owner's alone: others get no stock value.
      const { role } = await requireRole(['owner', 'staff'])
      const noCosts = () => Promise.resolve({} as Record<string, number>)
      const [sums, branchItems, costs, branchSupplies, supplyCosts, everywhere] = await Promise.all(
        [
          rpc(
            'sales_report',
            { p_from: range.from, p_to: range.to, ...branchArg(branchId) },
            reportSchema,
          ),
          stock.items.list(branchId),
          role === 'owner' ? stock.items.costs() : noCosts(),
          stock.supplies.list(branchId),
          role === 'owner' ? stock.supplies.costs() : noCosts(),
          branchId ? null : stockEverywhere(),
        ],
      )
      // Stock now: at the branch, or across every branch.
      const items = everywhere
        ? branchItems.map((item) => ({ ...item, quantity: everywhere.items.get(item.id) ?? 0 }))
        : branchItems
      const supplies = everywhere
        ? branchSupplies.map((supply) => ({
            ...supply,
            quantity: everywhere.supplies.get(supply.id) ?? 0,
          }))
        : branchSupplies
      const sold = toItemSales(sums.items)
      const report: SalesReport = {
        from: range.from,
        to: range.to,
        sales: sums.sales,
        orders: sums.orders,
        averageOrder: sums.orders === 0 ? 0 : Math.round(sums.sales / sums.orders),
        voided: sums.voided,
        voidedTotal: sums.voided_total,
        byPaymentMethod: sums.by_payment_method,
        byStaff: sums.by_staff.map((row) => ({
          staffId: row.staff_id,
          staffName: row.staff_name,
          sales: row.sales,
          orders: row.orders,
        })),
        byBranch: sums.by_branch.map((row) => ({
          branchId: row.branch_id,
          sales: row.sales,
          orders: row.orders,
        })),
        byDay: fillDays(
          range,
          sums.by_day.map((row) => ({
            dateKey: row.date_key,
            sales: row.sales,
            orders: row.orders,
          })),
        ),
        items: [...sold, ...unsoldItems(items, sold)],
        stockValue: valueStock(items, costs, { supplies, costs: supplyCosts, sales: [] }),
        supplies: supplyReports(
          supplies,
          sums.supply_use.map((row) => ({
            supplyId: row.supply_id,
            sourceItemId: row.source_item_id,
            sourceItemName: row.source_item_name,
            used: row.used,
          })),
        ),
      }
      return report
    },

    async exportOrders(range, branchId) {
      await checkRange(range, branchId)
      // Orders are read straight from the table, so ask here what the
      // database asks for reports: every branch is the owner's; one branch
      // needs a branch this person may see the sales of.
      const signedIn = await requireRole(['owner', 'staff'])
      if (!branchId) {
        if (signedIn.role !== 'owner') throw new AppError('permission_denied')
      } else {
        // A branch that isn't this business's (or theirs) is not found.
        await branchFor(client, options, branchId)
        await requireStaffCan(client, signedIn, 'view_sales')
      }
      const rows: z.infer<typeof orderRow>[] = []
      let total = 0
      // Oldest first, a page at a time, up to the export limit.
      for (let from = 0; from < EXPORT_MAX_ORDERS; from += EXPORT_PAGE) {
        const to = Math.min(from + EXPORT_PAGE, EXPORT_MAX_ORDERS) - 1
        const page = await readQuery(
          options,
          client
            .from('orders')
            .select(ORDER_COLUMNS, { count: 'exact' })
            .gte('date_key', range.from)
            .lte('date_key', range.to)
            .match(branchId ? { branch_id: branchId } : {})
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to)
            .then(({ data, error, count: rowCount }) => ({
              data: { rows: data, count: rowCount },
              error,
            })),
          z.object({ rows: z.array(orderRow), count: z.number().nullable() }),
        )
        rows.push(...page.rows)
        total = page.count ?? rows.length
        if (rows.length >= total || page.rows.length < to - from + 1) break
      }
      return { orders: rows.map(toOrder), truncated: total > EXPORT_MAX_ORDERS }
    },
  }
}
