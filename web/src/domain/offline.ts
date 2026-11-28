import { normalizeCart } from './orders'

/**
 * Selling without the internet. A phone that is already signed in keeps
 * selling from its own copy of the items; each sale is kept on the phone and
 * sent when the connection is back. The rules both sides share:
 *
 *   - An offline sale gets a code like "OFF-K7QM-0003" on its receipt (the
 *     phone can't ask the server for the next order number). It gets its
 *     normal number when it is sent, and keeps the code.
 *   - The sale happened and was paid for, so sending it never fails over
 *     stock: a count that ran out meanwhile stops at 0, and the order is
 *     flagged "stock_short" for the owner. Shared supplies stop at 0 as always.
 *   - It keeps the prices on its receipt. A price that changed since is
 *     flagged "price_changed".
 *   - It keeps the time it was made. A phone clock ahead of the server is
 *     corrected and flagged "clock_adjusted"; a sale older than
 *     OFFLINE_MAX_AGE_DAYS is refused.
 *
 * The same rules are in the database (create_offline_order).
 */

export type OfflineFlag = 'stock_short' | 'price_changed' | 'clock_adjusted'

export const OFFLINE_FLAGS: readonly OfflineFlag[] = [
  'stock_short',
  'price_changed',
  'clock_adjusted',
]

/** "Sold offline beyond stock" and friends, for the owner. */
export const OFFLINE_FLAG_LABEL: Record<OfflineFlag, string> = {
  stock_short: 'Stock ran short when it was sent',
  price_changed: 'A price had changed since',
  clock_adjusted: "The phone's clock was ahead",
}

export const OFFLINE_REF_PATTERN = /^OFF-[2-9A-HJ-NP-Z]{4}-\d{4,9}$/

/** How old an offline sale may be when it is sent. */
export const OFFLINE_MAX_AGE_DAYS = 90

/** How far ahead of the server a phone's clock may be before the time is corrected. */
export const OFFLINE_CLOCK_SLACK_MS = 5 * 60_000

export const OFFLINE_LIMITS = {
  nameMax: 120,
  maxUnitPrice: 1_000_000_000_000,
} as const

/** Unambiguous letters and digits (no 0, O, 1, I). */
const TAG_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/**
 * "OFF-K7QM-0003": a short tag from this phone's random device id, and the
 * phone's own running count of offline sales.
 */
export function offlineRef(deviceId: string, counter: number): string {
  const hex = deviceId.replace(/[^0-9a-f]/gi, '').padEnd(5, '0')
  let bits = parseInt(hex.slice(0, 5), 16)
  let tag = ''
  for (let index = 0; index < 4; index += 1) {
    tag = TAG_ALPHABET[bits % 32]! + tag
    bits = Math.floor(bits / 32)
  }
  return `OFF-${tag}-${String(Math.max(1, Math.trunc(counter))).padStart(4, '0')}`
}

export function isOfflineRef(value: unknown): value is string {
  return typeof value === 'string' && OFFLINE_REF_PATTERN.test(value)
}

/**
 * When the sale is recorded as made: its own time, unless the phone's clock
 * was ahead of the server (then now, flagged). Null when it can't be sent:
 * unreadable, or older than OFFLINE_MAX_AGE_DAYS.
 */
export function offlineSaleTime(
  soldAt: string,
  now: Date,
): { at: Date; clockAdjusted: boolean } | null {
  const at = new Date(soldAt)
  if (Number.isNaN(at.getTime())) return null
  if (now.getTime() - at.getTime() > OFFLINE_MAX_AGE_DAYS * 86_400_000) return null
  if (at.getTime() - now.getTime() > OFFLINE_CLOCK_SLACK_MS) return { at: now, clockAdjusted: true }
  return { at, clockAdjusted: false }
}

/** One line of an offline sale: what the receipt said. */
export interface OfflineLine {
  itemId: string
  name: string
  quantity: number
  /** Minor units, as charged. */
  unitPrice: number
}

/** True when the lines can be sent: each item once, whole quantities, prices in range, a name. */
export function validOfflineLines(lines: readonly OfflineLine[]): boolean {
  if (lines.length === 0) return false
  if (new Set(lines.map((line) => line.itemId)).size !== lines.length) return false
  if (normalizeCart(lines.map(({ itemId, quantity }) => ({ itemId, quantity }))) === null) {
    return false
  }
  return lines.every((line) => {
    if (line.quantity < 1) return false
    const name = line.name.replace(/\s+/g, ' ').trim()
    return (
      name.length >= 1 &&
      name.length <= OFFLINE_LIMITS.nameMax &&
      Number.isInteger(line.unitPrice) &&
      line.unitPrice >= 0 &&
      line.unitPrice <= OFFLINE_LIMITS.maxUnitPrice
    )
  })
}
