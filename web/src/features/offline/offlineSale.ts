import type { Item, OfflineOrderInput, Order } from '@/api/types'
import type { CartLine, PaymentMethod } from '@/domain/orders'
import type { PendingSale, SentSale } from './offlineStore'

/** The cart as the receipt will show it: today's names and prices on this phone. */
export function offlineInputFromCart(input: {
  clientOrderId: string
  offlineRef: string
  soldAt: Date
  lines: readonly CartLine[]
  itemsById: ReadonlyMap<string, Item>
  paymentMethod: PaymentMethod
  paymentReference: string
  customerName: string
  customerPhone: string
  note: string
  /** Where it is sold: kept with the sale, so it is recorded there whatever happens later. */
  branchId: string | null
}): OfflineOrderInput | null {
  const lines = []
  for (const line of input.lines) {
    const item = input.itemsById.get(line.itemId)
    if (!item) return null
    lines.push({
      itemId: item.id,
      name: item.name,
      quantity: line.quantity,
      unitPrice: item.price,
    })
  }
  return {
    clientOrderId: input.clientOrderId,
    offlineRef: input.offlineRef,
    soldAt: input.soldAt.toISOString(),
    lines,
    paymentMethod: input.paymentMethod,
    paymentReference: input.paymentReference,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    note: input.note,
    branchId: input.branchId,
  }
}

function cleaned(value: string): string | null {
  const text = value.replace(/\s+/g, ' ').trim()
  return text === '' ? null : text
}

/**
 * An offline sale as an order, for its receipt and its page. Its number is 0
 * until it is sent (the receipt then shows its offline code instead).
 */
export function orderFromPending(
  sale: PendingSale,
  sent: SentSale | undefined,
  businessDay: string,
): Order {
  const { input } = sale
  return {
    id: sent?.orderId ?? input.clientOrderId,
    orderNumber: sent?.orderNumber ?? 0,
    // Sales kept from before branches have none: they belong to the main branch.
    branchId: input.branchId ?? '',
    status: 'completed',
    staffId: '',
    staffName: sale.staffName,
    total: sale.total,
    paymentMethod: input.paymentMethod,
    paymentReference: cleaned(input.paymentReference),
    paymentConfirmedByName: sale.staffName,
    paymentConfirmedAt: input.soldAt,
    customerName: cleaned(input.customerName),
    customerPhone: cleaned(input.customerPhone),
    note: cleaned(input.note),
    dateKey: businessDay,
    createdAt: input.soldAt,
    voidedAt: null,
    voidedByName: null,
    voidReason: null,
    lines: input.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      lineTotal: line.unitPrice * line.quantity,
    })),
    offlineRef: input.offlineRef,
    offlineFlags: [],
  }
}
