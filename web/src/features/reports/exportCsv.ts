import type { Order } from '@/api/types'
import { csvAmount, toCsv } from '@/domain/csv'
import { formatOrderNumber, paymentMethodLabel } from '@/domain/orders'
import { minorUnitDigits } from '@/lib/money'

const HEADER = [
  'Order',
  'Date',
  'Time',
  'Status',
  'Taken by',
  'Payment method',
  'Payment reference',
  'Customer',
  'Item',
  'Quantity',
  'Unit price',
  'Line total',
  'Order total',
  'Void reason',
] as const

/**
 * One row per item sold, with the order's details repeated, so the file can be
 * filtered and summed in a spreadsheet. Amounts are plain decimals in the
 * business's currency. Customer phone numbers are left out on purpose.
 * With branch names (a business with more than one branch), a Branch column
 * follows the order number.
 */
export function ordersCsv(
  orders: readonly Order[],
  currency: string,
  timeZone: string,
  branchNames: Readonly<Record<string, string>> | null = null,
): string {
  const digits = minorUnitDigits(currency)
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const rows = orders.flatMap((order) =>
    order.lines.map((line) => [
      formatOrderNumber(order.orderNumber),
      ...(branchNames ? [branchNames[order.branchId] ?? ''] : []),
      order.dateKey,
      time.format(new Date(order.createdAt)),
      order.status === 'voided' ? 'Voided' : 'Completed',
      order.staffName,
      paymentMethodLabel(order.paymentMethod),
      order.paymentReference,
      order.customerName,
      line.name,
      line.quantity,
      csvAmount(line.unitPrice, digits),
      csvAmount(line.lineTotal, digits),
      csvAmount(order.total, digits),
      order.voidReason,
    ]),
  )
  const header = branchNames ? [HEADER[0], 'Branch', ...HEADER.slice(1)] : HEADER
  return toCsv(header, rows)
}

/** "tallybox-orders-2026-11-01-to-2026-11-30.csv", with the branch code for one branch. */
export function csvFileName(from: string, to: string, branchCode: string | null = null): string {
  const name = branchCode ? `tallybox-orders-${branchCode}` : 'tallybox-orders'
  return from === to ? `${name}-${from}.csv` : `${name}-${from}-to-${to}.csv`
}
