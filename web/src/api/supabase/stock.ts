import { z } from 'zod'
import { isAdjustReason } from '@/domain/stock'
import { availableToSell, suppliesCover, type SupplyUse } from '@/domain/supplies'
import { AppError } from '@/lib/errors'
import type {
  Item,
  ItemSupplyUse,
  ItemsApi,
  StockApi,
  StockModeChange,
  StockMovement,
  SuppliesApi,
  Supply,
} from '../types'
import {
  callRpc,
  fromReadError,
  isUuid,
  isoTime,
  pageRange,
  readQuery,
  requireSignedInRole,
  requireStaffCan,
  type Role,
  type SupabaseApiOptions,
  type TallyboxClient,
} from './client'
import { branchFor } from './branches'

/**
 * Items, shared supplies and stock on Supabase.
 *
 * Reads go straight to the tables, where Row Level Security decides what each
 * person may see. Every change goes through a database function, one
 * transaction each. Quantities are a branch's (branch_item_stock and
 * branch_supply_stock; a missing row is 0). "How many can be sold" is worked
 * out with the same pure rule as the demo (domain/supplies.ts).
 */

const itemRow = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  unit: z.string().nullable(),
  price: z.coerce.number(),
  tracks_own_stock: z.boolean(),
  low_stock_level: z.number(),
  active: z.boolean(),
})

const supplyRow = z.object({
  id: z.string(),
  name: z.string(),
  unit: z.string().nullable(),
  low_stock_level: z.number(),
  active: z.boolean(),
})

const stockRow = z.object({
  id: z.string(),
  quantity: z.number(),
  low_stock_level: z.number().nullable(),
})

/** A catalogue row with its quantity and low-stock level at the branch. */
type AtBranch<Row> = Row & { quantity: number; low_stock_level: number }

const supplyName = z.object({ id: z.string(), name: z.string(), unit: z.string().nullable() })

const useRow = z.object({ item_id: z.string(), supply_id: z.string(), units_per_sale: z.number() })

const modeSchema = z.object({
  tracks_own_stock: z.boolean(),
  supplies: z.array(z.object({ supply_id: z.string(), units_per_sale: z.number() })),
})

const movementRow = z.object({
  id: z.string(),
  branch_id: z.string(),
  item_id: z.string().nullable(),
  supply_id: z.string().nullable(),
  item_name: z.string(),
  source_item_id: z.string().nullable(),
  source_item_name: z.string().nullable(),
  type: z.enum(['opening', 'sale', 'void', 'restock', 'adjustment', 'transfer_out', 'transfer_in']),
  delta: z.number(),
  quantity_before: z.number(),
  quantity_after: z.number(),
  reason: z.string().nullable(),
  note: z.string().nullable(),
  order_id: z.string().nullable(),
  restock_id: z.string().nullable(),
  supplier: z.string().nullable(),
  unit_cost: z.coerce.number().nullable(),
  created_by: z.string().nullable(),
  created_by_name: z.string(),
  date_key: z.string(),
  created_at: z.string(),
  order: z.object({ order_number: z.coerce.number() }).nullable().optional(),
  transfer_id: z.string().nullable(),
  transfer: z.object({ transfer_number: z.coerce.number() }).nullable().optional(),
})

const byName = <Row extends { name: string }>(a: Row, b: Row) => a.name.localeCompare(b.name)

export function createStockApi(client: TallyboxClient, options: SupabaseApiOptions) {
  const requireRole = (roles: readonly Role[]) => requireSignedInRole(client, roles)
  const rpc = <Name extends Parameters<typeof callRpc>[2], Schema extends z.ZodType>(
    name: Name,
    args: Parameters<typeof callRpc<Name, Schema>>[3],
    schema: Schema,
  ) => callRpc(client, options, name, args, schema)

  const read = <Schema extends z.ZodType>(
    query: Parameters<typeof readQuery<Schema>>[1],
    schema: Schema,
  ) => readQuery(options, query, schema)

  /** Everything needed to describe items and supplies at a branch, read in parallel. */
  async function snapshot(branchId?: string | null) {
    await requireRole(['owner', 'staff'])
    const branch = await branchFor(client, options, branchId)
    const [itemRows, supplyRows, uses, itemStock, supplyStock] = await Promise.all([
      read(
        client
          .from('items')
          .select('id, name, category, unit, price, tracks_own_stock, low_stock_level, active')
          .is('removed_at', null),
        z.array(itemRow),
      ),
      read(
        client
          .from('supplies')
          .select('id, name, unit, low_stock_level, active')
          .is('removed_at', null),
        z.array(supplyRow),
      ),
      read(
        client.from('item_supplies').select('item_id, supply_id, units_per_sale'),
        z.array(useRow),
      ),
      read(
        client
          .from('branch_item_stock')
          .select('id:item_id, quantity, low_stock_level')
          .eq('branch_id', branch.id),
        z.array(stockRow),
      ),
      read(
        client
          .from('branch_supply_stock')
          .select('id:supply_id, quantity, low_stock_level')
          .eq('branch_id', branch.id),
        z.array(stockRow),
      ),
    ])
    const at = <Row extends { id: string; low_stock_level: number }>(
      rows: readonly Row[],
      stock: readonly z.infer<typeof stockRow>[],
    ): AtBranch<Row>[] => {
      const byId = new Map(stock.map((entry) => [entry.id, entry]))
      return rows.map((row) => {
        const here = byId.get(row.id)
        return {
          ...row,
          quantity: here?.quantity ?? 0,
          low_stock_level: here?.low_stock_level ?? row.low_stock_level,
        }
      })
    }
    return {
      branchId: branch.id,
      items: at(itemRows, itemStock),
      supplies: at(supplyRows, supplyStock),
      uses,
    }
  }

  type Snapshot = Awaited<ReturnType<typeof snapshot>>

  function describeUses(
    snap: { supplies: readonly z.infer<typeof supplyName>[] },
    uses: readonly { supply_id: string; units_per_sale: number }[],
  ): ItemSupplyUse[] {
    return uses.map((use) => {
      const supply = snap.supplies.find((candidate) => candidate.id === use.supply_id)
      return {
        supplyId: use.supply_id,
        name: supply?.name ?? 'Removed supply',
        unit: supply?.unit ?? null,
        unitsPerSale: use.units_per_sale,
      }
    })
  }

  function toItem(snap: Snapshot, row: AtBranch<z.infer<typeof itemRow>>): Item {
    const uses = snap.uses.filter((use) => use.item_id === row.id)
    const supplyUses: SupplyUse[] = uses.map((use) => ({
      supplyId: use.supply_id,
      unitsPerSale: use.units_per_sale,
    }))
    const suppliesById = new Map(snap.supplies.map((supply) => [supply.id, { ...supply }]))
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      unit: row.unit,
      price: row.price,
      tracksOwnStock: row.tracks_own_stock,
      quantity: row.quantity,
      supplies: describeUses(snap, uses),
      available: availableToSell({ tracksOwnStock: row.tracks_own_stock, quantity: row.quantity }),
      suppliesCover: suppliesCover({ supplies: supplyUses }, suppliesById),
      lowStockLevel: row.low_stock_level,
      active: row.active,
    }
  }

  function toSupply(snap: Snapshot, row: AtBranch<z.infer<typeof supplyRow>>): Supply {
    return {
      id: row.id,
      name: row.name,
      unit: row.unit,
      quantity: row.quantity,
      lowStockLevel: row.low_stock_level,
      active: row.active,
      usedBy: snap.uses
        .filter((use) => use.supply_id === row.id)
        .map((use) => ({ use, item: snap.items.find((candidate) => candidate.id === use.item_id) }))
        .filter(({ item }) => item?.active)
        .map(({ use, item }) => ({
          itemId: use.item_id,
          name: item!.name,
          unitsPerSale: use.units_per_sale,
        }))
        .sort(byName),
    }
  }

  async function oneItem(itemId: string, branchId?: string | null): Promise<Item> {
    const snap = await snapshot(branchId)
    const row = snap.items.find((candidate) => candidate.id === itemId)
    if (!row) throw new AppError('not_found')
    return toItem(snap, row)
  }

  async function oneSupply(supplyId: string, branchId?: string | null): Promise<Supply> {
    const snap = await snapshot(branchId)
    const row = snap.supplies.find((candidate) => candidate.id === supplyId)
    if (!row) throw new AppError('not_found')
    return toSupply(snap, row)
  }

  const items: ItemsApi = {
    async list(branchId) {
      const snap = await snapshot(branchId)
      return snap.items.map((row) => toItem(snap, row)).sort(byName)
    },

    async costs() {
      await requireRole(['owner'])
      const rows = await read(
        client.from('item_costs').select('item_id, cost_price'),
        z.array(z.object({ item_id: z.string(), cost_price: z.coerce.number() })),
      )
      return Object.fromEntries(rows.map((row) => [row.item_id, row.cost_price]))
    },

    async upsert(input) {
      await rpc(
        'upsert_item',
        {
          p_item_id: input.itemId,
          p_name: input.name,
          p_category: input.category,
          p_unit: input.unit,
          p_price: input.price,
          p_cost_price: input.costPrice as number,
          p_low_stock_level: input.lowStockLevel as number,
          p_opening_quantity: input.openingQuantity,
          p_tracks_own_stock: input.tracksOwnStock,
          p_supplies: input.supplies.map((use) => ({
            supply_id: use.supplyId,
            units_per_sale: use.unitsPerSale,
          })),
          ...(input.openingBranchId ? { p_branch_id: input.openingBranchId } : {}),
        },
        z.string(),
      )
      return oneItem(input.itemId, input.openingBranchId)
    },

    async archive(itemId) {
      await rpc('archive_item', { p_item_id: itemId }, z.unknown())
    },

    async restore(itemId) {
      await rpc('restore_item', { p_item_id: itemId }, z.unknown())
    },

    async delete(itemId) {
      await requireRole(['owner'])
      if (!isUuid(itemId)) throw new AppError('not_found')
      const outcome = await rpc(
        'delete_item',
        { p_item_id: itemId },
        z.enum(['deleted', 'removed']),
      )
      return { outcome }
    },

    async renameCategory({ from, to }) {
      await requireRole(['owner'])
      const changed = await rpc('rename_category', { p_from: from, p_to: to }, z.number())
      return { changed }
    },

    async stockModeChanges(itemId) {
      await requireRole(['owner'])
      const [rows, supplies] = await Promise.all([
        read(
          client
            .from('stock_mode_changes')
            .select('id, changed_by_name, changed_at, before, after')
            .eq('item_id', itemId)
            .order('changed_at', { ascending: false }),
          z.array(
            z.object({
              id: z.string(),
              changed_by_name: z.string(),
              changed_at: z.string(),
              before: modeSchema,
              after: modeSchema,
            }),
          ),
        ),
        read(client.from('supplies').select('id, name, unit'), z.array(supplyName)),
      ])
      return rows.map((row): StockModeChange => ({
        id: row.id,
        changedAt: isoTime(row.changed_at),
        changedByName: row.changed_by_name,
        before: {
          tracksOwnStock: row.before.tracks_own_stock,
          supplies: describeUses({ supplies }, row.before.supplies),
        },
        after: {
          tracksOwnStock: row.after.tracks_own_stock,
          supplies: describeUses({ supplies }, row.after.supplies),
        },
      }))
    },
  }

  const supplies: SuppliesApi = {
    async list(branchId) {
      const snap = await snapshot(branchId)
      return snap.supplies.map((row) => toSupply(snap, row)).sort(byName)
    },

    async costs() {
      await requireRole(['owner'])
      const rows = await read(
        client.from('supply_costs').select('supply_id, cost_price'),
        z.array(z.object({ supply_id: z.string(), cost_price: z.coerce.number() })),
      )
      return Object.fromEntries(rows.map((row) => [row.supply_id, row.cost_price]))
    },

    async upsert(input) {
      await rpc(
        'upsert_supply',
        {
          p_supply_id: input.supplyId,
          p_name: input.name,
          p_unit: input.unit,
          p_cost_price: input.costPrice as number,
          p_low_stock_level: input.lowStockLevel as number,
          p_opening_quantity: input.openingQuantity,
          ...(input.openingBranchId ? { p_branch_id: input.openingBranchId } : {}),
        },
        z.string(),
      )
      return oneSupply(input.supplyId, input.openingBranchId)
    },

    async archive(supplyId) {
      await rpc('archive_supply', { p_supply_id: supplyId }, z.unknown())
    },

    async restore(supplyId) {
      await rpc('restore_supply', { p_supply_id: supplyId }, z.unknown())
    },

    async delete(supplyId) {
      await requireRole(['owner'])
      if (!isUuid(supplyId)) throw new AppError('not_found')
      const outcome = await rpc(
        'delete_supply',
        { p_supply_id: supplyId },
        z.enum(['deleted', 'removed']),
      )
      return { outcome }
    },
  }

  /** The quantity right now at a branch, for an item or a supply (to explain a stale count). */
  async function currentQuantity(target: {
    itemId?: string
    supplyId?: string
    branchId?: string | null
  }) {
    const branch = await branchFor(client, options, target.branchId)
    const rows = target.itemId
      ? await read(
          client
            .from('branch_item_stock')
            .select('quantity')
            .eq('branch_id', branch.id)
            .eq('item_id', target.itemId),
          z.array(z.object({ quantity: z.number() })),
        )
      : await read(
          client
            .from('branch_supply_stock')
            .select('quantity')
            .eq('branch_id', branch.id)
            .eq('supply_id', target.supplyId ?? ''),
          z.array(z.object({ quantity: z.number() })),
        )
    return rows[0]?.quantity ?? 0
  }

  const stock: StockApi = {
    async restock(input) {
      const restockId = await rpc(
        'record_restock',
        {
          p_client_id: input.clientId,
          p_received_on: input.receivedOn,
          p_supplier: input.supplier,
          p_note: input.note,
          p_lines: input.lines.map((line) => ({
            ...(line.itemId ? { item_id: line.itemId } : {}),
            ...(line.supplyId ? { supply_id: line.supplyId } : {}),
            quantity: line.quantity,
            unit_cost: line.unitCost,
          })),
          ...(input.branchId ? { p_branch_id: input.branchId } : {}),
        },
        z.string(),
      )
      return { restockId }
    },

    async adjust(input) {
      try {
        const quantity = await rpc(
          'adjust_stock',
          {
            // Both are always sent (one as null) so the server finds the function.
            p_item_id: (input.itemId ?? null) as string,
            p_supply_id: (input.supplyId ?? null) as string,
            p_counted_quantity: input.countedQuantity,
            p_expected_quantity: input.expectedQuantity,
            p_reason: input.reason,
            p_note: input.note,
            ...(input.branchId ? { p_branch_id: input.branchId } : {}),
          },
          z.number(),
        )
        return { quantity }
      } catch (thrown) {
        // Stock changed while counting: say what it is now, as the demo does.
        if (thrown instanceof AppError && thrown.code === 'conflict') {
          const quantity = await currentQuantity(input)
          throw new AppError('conflict', { cause: thrown, details: { quantity } })
        }
        throw thrown
      }
    },

    async movements(filter) {
      // The read rules show each person only the branches whose stock they may see.
      await requireStaffCan(client, await requireRole(['owner', 'staff']), 'view_stock')
      const range = pageRange(filter.offset, filter.limit)
      let query = client
        .from('stock_movements')
        .select(
          'id, branch_id, item_id, supply_id, item_name, source_item_id, source_item_name, type, delta, quantity_before, quantity_after, reason, note, order_id, restock_id, transfer_id, supplier, unit_cost, created_by, created_by_name, date_key, created_at, order:orders!stock_movements_order_fk(order_number), transfer:stock_transfers!stock_movements_transfer_fk(transfer_number)',
          { count: 'exact' },
        )
      if (filter.branchId) query = query.eq('branch_id', filter.branchId)
      if (filter.itemId) query = query.eq('item_id', filter.itemId)
      if (filter.supplyId) query = query.eq('supply_id', filter.supplyId)
      if (filter.type) query = query.eq('type', filter.type)
      if (filter.from) query = query.gte('date_key', filter.from)
      if (filter.to) query = query.lte('date_key', filter.to)
      if (filter.userId) query = query.eq('created_by', filter.userId)

      if (!options.isOnline()) throw new AppError('offline')
      const { data, error, count } = await query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(range.from, range.to)
      if (error) throw fromReadError(error)
      const parsed = z.array(movementRow).safeParse(data)
      if (!parsed.success) throw new AppError('server', { cause: parsed.error })
      const rows = parsed.data
      return {
        total: count ?? rows.length,
        rows: rows.map((row): StockMovement => ({
          id: row.id,
          branchId: row.branch_id,
          itemId: row.item_id,
          supplyId: row.supply_id,
          itemName: row.item_name,
          sourceItemId: row.source_item_id,
          sourceItemName: row.source_item_name,
          type: row.type,
          delta: row.delta,
          quantityBefore: row.quantity_before,
          quantityAfter: row.quantity_after,
          reason: isAdjustReason(row.reason) ? row.reason : null,
          note: row.note,
          orderId: row.order_id,
          orderNumber: row.order?.order_number ?? null,
          restockId: row.restock_id,
          transferId: row.transfer_id,
          transferNumber: row.transfer?.transfer_number ?? null,
          supplier: row.supplier,
          unitCost: row.unit_cost,
          createdById: row.created_by,
          createdByName: row.created_by_name,
          dateKey: row.date_key,
          createdAt: isoTime(row.created_at),
        })),
      }
    },
  }

  return { items, supplies, stock }
}
