import { DAY_MS } from '@/domain/access'
import type { PaymentMethod } from '@/domain/orders'
import { dateKey } from '@/lib/dates'
import type { MockBranch, MockBranchStock, MockOrder, MockStockMovement, MockItem } from './store'

interface LekkiSeedInput {
  now: Date
  businessId: string
  timezone: string
  /** The business's last order number so far. */
  orderCounter: number
  /** Its items, as they end up (no quantity: Lekki's stock is its own). */
  items: readonly MockItem[]
  owner: { id: string; name: string }
  staff: { id: string; name: string }
}

export interface LekkiSeed {
  branch: MockBranch
  branchStock: MockBranchStock[]
  stockMovements: MockStockMovement[]
  orders: MockOrder[]
  orderCounter: number
}

/**
 * Sunrise Pharmacy's second branch, Lekki: opened two days ago with its own
 * smaller stock, and a few sales today, so branches can be tried in the demo.
 * Its stock equals the sum of its own ledger, like every branch's.
 */
export function createLekkiSeed(input: LekkiSeedInput): LekkiSeed {
  const { now, businessId, timezone, owner, staff } = input
  const nowMs = now.getTime()
  const iso = (ms: number) => new Date(ms).toISOString()
  const branchId = `branch-${businessId}-lekki`
  const openedAt = nowMs - 2 * DAY_MS
  let counter = 0
  const id = (prefix: string) => `${prefix}-${branchId}-${(counter += 1)}`

  const branch: MockBranch = {
    id: branchId,
    businessId,
    name: 'Lekki',
    code: 'lekki',
    address: '3 Example Close, Lekki',
    phone: '0801 000 0003',
    isDefault: false,
    active: true,
    createdAt: iso(openedAt - DAY_MS),
  }

  const stocked = input.items.filter((item) => item.active && item.tracksOwnStock)
  const quantity = new Map<string, number>()
  const stockMovements: MockStockMovement[] = []
  const move = (
    item: MockItem,
    type: MockStockMovement['type'],
    delta: number,
    at: number,
    by: { id: string; name: string },
    extra: Partial<MockStockMovement> = {},
  ) => {
    const before = quantity.get(item.id) ?? 0
    quantity.set(item.id, before + delta)
    stockMovements.push({
      id: id('move'),
      businessId,
      branchId,
      itemId: item.id,
      supplyId: null,
      itemName: item.name,
      sourceItemId: null,
      sourceItemName: null,
      type,
      delta,
      quantityBefore: before,
      quantityAfter: before + delta,
      reason: null,
      note: null,
      orderId: null,
      restockId: null,
      supplier: null,
      unitCost: null,
      createdBy: by.id,
      createdByName: by.name,
      dateKey: dateKey(new Date(at), timezone),
      createdAt: iso(at),
      ...extra,
    })
  }

  // Opening counts: the whole catalogue, a smaller shop than the main branch, a few already low.
  stocked.forEach((item, index) => {
    const count = index % 9 === 0 ? item.lowStockLevel : 10 + ((index * 7) % 25)
    if (count > 0) move(item, 'opening', count, openedAt, owner)
  })

  // A few sales in the last minutes, after the main branch's latest ones.
  // The business's own midnight: back in 15-minute steps, then minutes.
  const today = dateKey(now, timezone)
  let localMidnight = nowMs
  for (const step of [15 * 60_000, 60_000]) {
    while (dateKey(new Date(localMidnight - step), timezone) === today) localMidnight -= step
  }
  const sinceMidnight = nowMs - localMidnight
  const orders: MockOrder[] = []
  let orderCounter = input.orderCounter
  const sales: [number, { id: string; name: string }, PaymentMethod, [number, number][]][] = [
    [3, staff, 'cash', [[1, 2]]],
    [
      2,
      owner,
      'bank_transfer',
      [
        [2, 1],
        [3, 2],
      ],
    ],
    [1, staff, 'card', [[4, 1]]],
  ]
  for (const [minutes, by, paymentMethod, cart] of sales) {
    const at = nowMs - Math.min(minutes * 60_000, Math.floor((sinceMidnight * minutes) / 40))
    const lines = cart
      .map(([index, count]) => ({ item: stocked[index], count }))
      .filter((line): line is { item: MockItem; count: number } => line.item !== undefined)
      .map(({ item, count }) => ({
        itemId: item.id,
        name: item.name,
        unitPrice: item.price,
        quantity: count,
        lineTotal: item.price * count,
      }))
    if (lines.length === 0) continue
    orderCounter += 1
    const orderId = id('order')
    for (const line of lines) {
      const item = stocked.find((candidate) => candidate.id === line.itemId)!
      move(item, 'sale', -line.quantity, at, by, { orderId })
    }
    orders.push({
      id: orderId,
      businessId,
      branchId,
      orderNumber: orderCounter,
      clientOrderId: id('client-order'),
      staffId: by.id,
      staffName: by.name,
      total: lines.reduce((sum, line) => sum + line.lineTotal, 0),
      paymentMethod,
      paymentReference: paymentMethod === 'cash' ? null : `TRF${300100 + orders.length}`,
      paymentConfirmedBy: by.id,
      paymentConfirmedByName: by.name,
      paymentConfirmedAt: iso(at),
      customerName: null,
      customerPhone: null,
      note: null,
      status: 'completed',
      dateKey: dateKey(new Date(at), timezone),
      createdAt: iso(at),
      voidedAt: null,
      voidedBy: null,
      voidedByName: null,
      voidReason: null,
      lines,
    })
  }

  const branchStock: MockBranchStock[] = stocked.map((item) => ({
    branchId,
    businessId,
    itemId: item.id,
    supplyId: null,
    quantity: quantity.get(item.id) ?? 0,
    lowStockLevel: null,
  }))

  return { branch, branchStock, stockMovements, orders, orderCounter }
}
