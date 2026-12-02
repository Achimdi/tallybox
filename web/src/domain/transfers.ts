/**
 * Stock transfers between two branches of one business.
 *
 *   pending     created; nothing has moved, it can still be cancelled
 *   in_transit  dispatched: the sending branch's stock went down
 *   received    the receiving branch counted what arrived; its stock went up
 *   cancelled   stopped before it was dispatched; nothing ever moved
 *
 * What was sent but did not arrive is written off as lost on the transfer
 * (with an explanation), and counted at neither branch. Transfers are never
 * sales, deliveries or revenue. The database applies the same rules
 * (supabase/migrations/..._stock_transfers.sql).
 */

import { stockTargetKey } from './stock'

export type TransferStatus = 'pending' | 'in_transit' | 'received' | 'cancelled'

export const TRANSFER_STATUSES: readonly { value: TransferStatus; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'in_transit', label: 'In transit' },
  { value: 'received', label: 'Received' },
  { value: 'cancelled', label: 'Cancelled' },
]

export function transferStatusLabel(status: TransferStatus): string {
  return TRANSFER_STATUSES.find((entry) => entry.value === status)?.label ?? status
}

export function isTransferStatus(value: unknown): value is TransferStatus {
  return TRANSFER_STATUSES.some((entry) => entry.value === value)
}

export const TRANSFER_LIMITS = {
  maxLines: 100,
  maxQuantity: 1_000_000,
  noteMax: 200,
  discrepancyNoteMax: 200,
} as const

/** "TR-0007": numbered per business, in the order they were created. */
export function formatTransferNumber(number: number): string {
  return `TR-${String(number).padStart(4, '0')}`
}

/** One line of a new transfer: an item that counts its own stock, or a shared supply. */
export interface TransferLineInput {
  itemId?: string
  supplyId?: string
  quantity: number
}

const wholeIn = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max

/** Each item or supply once, whole quantities from 1, at most 100 lines. */
export function transferLinesProblem(
  lines: readonly TransferLineInput[],
): 'empty' | 'too_many' | 'target' | 'duplicate' | 'quantity' | null {
  if (lines.length === 0) return 'empty'
  if (lines.length > TRANSFER_LIMITS.maxLines) return 'too_many'
  if (lines.some((line) => Boolean(line.itemId) === Boolean(line.supplyId))) return 'target'
  if (new Set(lines.map(stockTargetKey)).size !== lines.length) return 'duplicate'
  if (lines.some((line) => !wholeIn(line.quantity, 1, TRANSFER_LIMITS.maxQuantity))) {
    return 'quantity'
  }
  return null
}

/** Quantities per line id, as the dispatch and receive forms send them. */
export interface LineQuantity {
  lineId: string
  quantity: number
}

interface LineCounts {
  id: string
  quantityRequested: number
  quantityDispatched: number | null
  quantityReceived: number | null
}

/**
 * What is sent: every line once, from 0 up to what was asked for (never
 * more), and something on at least one line.
 */
export function dispatchProblem(
  lines: readonly LineCounts[],
  sent: readonly LineQuantity[],
): 'lines' | 'quantity' | 'nothing' | null {
  const ids = new Set(lines.map((line) => line.id))
  if (
    sent.length !== lines.length ||
    new Set(sent.map((entry) => entry.lineId)).size !== sent.length
  )
    return 'lines'
  if (sent.some((entry) => !ids.has(entry.lineId))) return 'lines'
  const asked = new Map(lines.map((line) => [line.id, line.quantityRequested]))
  if (sent.some((entry) => !wholeIn(entry.quantity, 0, asked.get(entry.lineId) ?? 0))) {
    return 'quantity'
  }
  if (sent.every((entry) => entry.quantity === 0)) return 'nothing'
  return null
}

/**
 * What arrived: every line that was sent, once, from 0 up to what was sent.
 * Anything short needs an explanation, kept on the transfer.
 */
export function receiveProblem(
  lines: readonly LineCounts[],
  received: readonly LineQuantity[],
  discrepancyNote: string,
): 'lines' | 'quantity' | 'note' | null {
  const sentLines = lines.filter((line) => (line.quantityDispatched ?? 0) > 0)
  const sent = new Map(sentLines.map((line) => [line.id, line.quantityDispatched ?? 0]))
  if (
    received.length !== sentLines.length ||
    new Set(received.map((entry) => entry.lineId)).size !== received.length ||
    received.some((entry) => !sent.has(entry.lineId))
  ) {
    return 'lines'
  }
  if (received.some((entry) => !wholeIn(entry.quantity, 0, sent.get(entry.lineId) ?? 0))) {
    return 'quantity'
  }
  const short = received.some((entry) => entry.quantity < (sent.get(entry.lineId) ?? 0))
  const note = discrepancyNote.trim()
  if (note.length > TRANSFER_LIMITS.discrepancyNoteMax) return 'note'
  if (short && note.length === 0) return 'note'
  return null
}

/** Sent but not received: written off as lost. 0 until the transfer is received. */
export function missingOf(line: LineCounts): number {
  if (line.quantityDispatched === null || line.quantityReceived === null) return 0
  return Math.max(0, line.quantityDispatched - line.quantityReceived)
}

export function totalMissing(lines: readonly LineCounts[]): number {
  return lines.reduce((sum, line) => sum + missingOf(line), 0)
}

/** Only a pending transfer can be dispatched or cancelled; only one in transit received. */
export const canDispatch = (status: TransferStatus) => status === 'pending'
export const canCancel = (status: TransferStatus) => status === 'pending'
export const canReceive = (status: TransferStatus) => status === 'in_transit'

/** Still to be finished: waiting to be sent or on its way. */
export const isOpenTransfer = (status: TransferStatus) =>
  status === 'pending' || status === 'in_transit'
