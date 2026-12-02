import { z } from 'zod'
import type { LineQuantity } from '@/domain/transfers'
import { AppError } from '@/lib/errors'
import type { StockTransfer, TransfersApi } from '../types'
import {
  callRpc,
  fromReadError,
  isUuid,
  isoTime,
  pageRange,
  readQuery,
  requireSignedInRole,
  requireStaffCan,
  type SupabaseApiOptions,
  type TallyboxClient,
} from './client'

/**
 * Stock transfers between branches on Supabase. Row Level Security shows each
 * person the transfers from or to the branches whose stock they may see;
 * every step goes through a database function, one transaction each.
 */

const lineRow = z.object({
  id: z.string(),
  item_id: z.string().nullable(),
  supply_id: z.string().nullable(),
  name: z.string(),
  position: z.number(),
  quantity_requested: z.number(),
  quantity_dispatched: z.number().nullable(),
  quantity_received: z.number().nullable(),
})

const transferRow = z.object({
  id: z.string(),
  transfer_number: z.number(),
  from_branch_id: z.string(),
  to_branch_id: z.string(),
  status: z.enum(['pending', 'in_transit', 'received', 'cancelled']),
  note: z.string().nullable(),
  discrepancy_note: z.string().nullable(),
  created_by: z.string().nullable(),
  created_by_name: z.string(),
  created_at: z.string(),
  dispatched_by_name: z.string().nullable(),
  dispatched_at: z.string().nullable(),
  received_by_name: z.string().nullable(),
  received_at: z.string().nullable(),
  cancelled_by_name: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  lines: z.array(lineRow),
})

const COLUMNS =
  'id, transfer_number, from_branch_id, to_branch_id, status, note, discrepancy_note, created_by, created_by_name, created_at, dispatched_by_name, dispatched_at, received_by_name, received_at, cancelled_by_name, cancelled_at, lines:stock_transfer_lines(id, item_id, supply_id, name, position, quantity_requested, quantity_dispatched, quantity_received)'

const time = (value: string | null) => (value ? isoTime(value) : null)

function toTransfer(row: z.infer<typeof transferRow>): StockTransfer {
  return {
    id: row.id,
    number: row.transfer_number,
    fromBranchId: row.from_branch_id,
    toBranchId: row.to_branch_id,
    status: row.status,
    note: row.note,
    discrepancyNote: row.discrepancy_note,
    createdById: row.created_by,
    createdByName: row.created_by_name,
    createdAt: isoTime(row.created_at),
    dispatchedByName: row.dispatched_by_name,
    dispatchedAt: time(row.dispatched_at),
    receivedByName: row.received_by_name,
    receivedAt: time(row.received_at),
    cancelledByName: row.cancelled_by_name,
    cancelledAt: time(row.cancelled_at),
    lines: [...row.lines]
      .sort((a, b) => a.position - b.position)
      .map((line) => ({
        id: line.id,
        itemId: line.item_id,
        supplyId: line.supply_id,
        name: line.name,
        quantityRequested: line.quantity_requested,
        quantityDispatched: line.quantity_dispatched,
        quantityReceived: line.quantity_received,
      })),
  }
}

const asLines = (lines: readonly LineQuantity[]) =>
  lines.map((line) => ({ line_id: line.lineId, quantity: line.quantity }))

export function createTransfersApi(
  client: TallyboxClient,
  options: SupabaseApiOptions,
): TransfersApi {
  const viewer = async () =>
    requireStaffCan(client, await requireSignedInRole(client, ['owner', 'staff']), 'view_stock')

  async function get(transferId: string): Promise<StockTransfer> {
    await requireSignedInRole(client, ['owner', 'staff'])
    if (!isUuid(transferId)) throw new AppError('not_found')
    const rows = await readQuery(
      options,
      client.from('stock_transfers').select(COLUMNS).eq('id', transferId),
      z.array(transferRow),
    )
    const row = rows[0]
    if (!row) throw new AppError('not_found')
    return toTransfer(row)
  }

  /**
   * After an insufficient_stock refusal (the database says only that), says
   * which lines the sending branch is short of, as the demo does.
   */
  async function shortfalls(transferId: string, sent: readonly LineQuantity[] | undefined) {
    const transfer = await get(transferId)
    const wanted = new Map(
      (
        sent ??
        transfer.lines.map((line) => ({ lineId: line.id, quantity: line.quantityRequested }))
      ).map((entry) => [entry.lineId, entry.quantity]),
    )
    const itemIds = transfer.lines.flatMap((line) => (line.itemId ? [line.itemId] : []))
    const supplyIds = transfer.lines.flatMap((line) => (line.supplyId ? [line.supplyId] : []))
    const stock = z.array(
      z.object({
        item_id: z.string().optional(),
        supply_id: z.string().optional(),
        quantity: z.number(),
      }),
    )
    const [items, supplies] = await Promise.all([
      itemIds.length
        ? readQuery(
            options,
            client
              .from('branch_item_stock')
              .select('item_id, quantity')
              .eq('branch_id', transfer.fromBranchId)
              .in('item_id', itemIds),
            stock,
          )
        : Promise.resolve([]),
      supplyIds.length
        ? readQuery(
            options,
            client
              .from('branch_supply_stock')
              .select('supply_id, quantity')
              .eq('branch_id', transfer.fromBranchId)
              .in('supply_id', supplyIds),
            stock,
          )
        : Promise.resolve([]),
    ])
    return transfer.lines
      .map((line) => {
        const row = line.itemId
          ? items.find((entry) => entry.item_id === line.itemId)
          : supplies.find((entry) => entry.supply_id === line.supplyId)
        return {
          ...(line.itemId ? { itemId: line.itemId } : { supplyId: line.supplyId ?? '' }),
          name: line.name,
          requested: wanted.get(line.id) ?? 0,
          available: row?.quantity ?? 0,
        }
      })
      .filter((problem) => problem.requested > problem.available)
  }

  return {
    async branches() {
      await requireSignedInRole(client, ['owner', 'staff'])
      const rows = await callRpc(
        client,
        options,
        'transfer_branches',
        {},
        z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            active: z.boolean(),
            is_default: z.boolean(),
          }),
        ),
      )
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        active: row.active,
        isDefault: row.is_default,
      }))
    },

    async list(filter) {
      await viewer()
      if (filter.branchId && !isUuid(filter.branchId)) return { rows: [], total: 0 }
      const range = pageRange(filter.offset, filter.limit)
      let query = client.from('stock_transfers').select(COLUMNS, { count: 'exact' })
      if (filter.status === 'open') query = query.in('status', ['pending', 'in_transit'])
      else if (filter.status) query = query.eq('status', filter.status)
      if (filter.branchId) {
        query = query.or(`from_branch_id.eq.${filter.branchId},to_branch_id.eq.${filter.branchId}`)
      }
      if (!options.isOnline()) throw new AppError('offline')
      const { data, error, count } = await query
        .order('transfer_number', { ascending: false })
        .range(range.from, range.to)
      if (error) throw fromReadError(error)
      const parsed = z.array(transferRow).safeParse(data)
      if (!parsed.success) throw new AppError('server', { cause: parsed.error })
      return { rows: parsed.data.map(toTransfer), total: count ?? parsed.data.length }
    },

    get,

    async create(input) {
      await requireSignedInRole(client, ['owner', 'staff'])
      const transferId = await callRpc(
        client,
        options,
        'create_transfer',
        {
          p_client_id: input.clientId,
          p_from_branch_id: input.fromBranchId,
          p_to_branch_id: input.toBranchId,
          p_note: input.note,
          p_lines: input.lines.map((line) => ({
            ...(line.itemId ? { item_id: line.itemId } : {}),
            ...(line.supplyId ? { supply_id: line.supplyId } : {}),
            quantity: line.quantity,
          })),
        },
        z.string(),
      )
      return get(transferId)
    },

    async dispatch(input) {
      await requireSignedInRole(client, ['owner', 'staff'])
      try {
        await callRpc(
          client,
          options,
          'dispatch_transfer',
          {
            p_transfer_id: input.transferId,
            ...(input.lines ? { p_lines: asLines(input.lines) } : {}),
          },
          z.unknown(),
        )
      } catch (thrown) {
        if (thrown instanceof AppError && thrown.code === 'insufficient_stock') {
          const problems = await shortfalls(input.transferId, input.lines)
          throw new AppError('insufficient_stock', { cause: thrown, details: { problems } })
        }
        throw thrown
      }
      return get(input.transferId)
    },

    async receive(input) {
      await requireSignedInRole(client, ['owner', 'staff'])
      await callRpc(
        client,
        options,
        'receive_transfer',
        {
          p_transfer_id: input.transferId,
          p_lines: asLines(input.lines),
          p_discrepancy_note: input.discrepancyNote,
        },
        z.unknown(),
      )
      return get(input.transferId)
    },

    async cancel(transferId) {
      await requireSignedInRole(client, ['owner', 'staff'])
      await callRpc(client, options, 'cancel_transfer', { p_transfer_id: transferId }, z.unknown())
      return get(transferId)
    },
  }
}
