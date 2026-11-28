import { useSyncExternalStore } from 'react'
import type { Branch, BusinessSettings, Item, OfflineOrderInput, Supply } from '@/api/types'
import { offlineRef } from '@/domain/offline'
import { deviceId } from '@/lib/device'
import { readStored, removeStored, writeStored, writeStoredChecked } from '@/lib/storage'

/**
 * What this phone keeps so it can sell without the internet, one record per
 * person signed in on it:
 *
 *   - a copy of what selling needs (items, supplies, the shop's details and
 *     logo for receipts), refreshed whenever the app reads them online;
 *   - the sales made offline and not yet sent, which stay here until the
 *     server has recorded them (signing out keeps them for next time);
 *   - the last few sales that were sent, to link a paper receipt's code to
 *     its order number.
 *
 * Kept in localStorage: small, and still there after the browser restarts.
 */

export interface SellingSnapshot {
  savedAt: string
  businessId: string
  /**
   * The branch whose stock this copy holds: offline, the phone sells there.
   * Missing in copies saved before branches: the main branch.
   */
  branchId?: string | null
  /** The business's branches, for receipts. Missing in older copies. */
  branches?: Branch[]
  items: Item[]
  supplies: Supply[]
  settings: BusinessSettings
  /** The logo as a data URL, so offline receipts still show it. */
  logoDataUrl: string | null
  /** The logo address it was made from, to know when to fetch it again. */
  logoSource: string | null
}

export interface PendingSale {
  input: OfflineOrderInput
  staffName: string
  total: number
  /** Waiting to be sent, or refused in a way trying again won't fix. */
  status: 'waiting' | 'failed'
  /** Why it was refused, in words. */
  problem: string | null
  /** The held order the cart came from, discarded once the sale is sent. */
  heldOrderId?: string | null
}

export interface SentSale {
  clientOrderId: string
  offlineRef: string
  orderId: string
  orderNumber: number
}

export interface OfflineState {
  snapshot: SellingSnapshot | null
  pending: PendingSale[]
  sent: SentSale[]
}

const EMPTY: OfflineState = { snapshot: null, pending: [], sent: [] }
const SENT_KEPT = 50
const COUNTER_KEY = 'tb.offline.counter'
const keyFor = (userId: string) => `tb.offline.${userId}`

const listeners = new Set<() => void>()
function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  // Another tab of the same app changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith('tb.offline.')) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** The same object while nothing changed, as useSyncExternalStore needs. */
const parsed = new Map<string, { raw: string | null; state: OfflineState }>()

export function readOffline(userId: string): OfflineState {
  const key = keyFor(userId)
  const raw = readStored('local', key)
  const cached = parsed.get(key)
  if (cached && cached.raw === raw) return cached.state
  let state = EMPTY
  if (raw) {
    try {
      const value = JSON.parse(raw) as Partial<OfflineState>
      state = {
        snapshot: value.snapshot ?? null,
        pending: Array.isArray(value.pending) ? value.pending : [],
        sent: Array.isArray(value.sent) ? value.sent : [],
      }
    } catch {
      state = EMPTY
    }
  }
  parsed.set(key, { raw, state })
  return state
}

function write(userId: string, state: OfflineState, checked = false): boolean {
  const value = JSON.stringify(state)
  const kept = checked
    ? writeStoredChecked('local', keyFor(userId), value)
    : (writeStored('local', keyFor(userId), value), true)
  emit()
  return kept
}

function update(userId: string, change: (state: OfflineState) => OfflineState): void {
  write(userId, change(readOffline(userId)))
}

/** Everything this phone keeps for a person, kept up to date. */
export function useOfflineState(userId: string): OfflineState {
  return useSyncExternalStore(
    subscribe,
    () => readOffline(userId),
    () => EMPTY,
  )
}

export function saveSnapshot(userId: string, snapshot: SellingSnapshot): void {
  update(userId, (state) => ({ ...state, snapshot }))
}

/**
 * Keeps a sale made offline. False when the phone couldn't store it (full or
 * blocked storage): then nothing was kept and the cart must stay as it is.
 */
export function addPendingSale(userId: string, sale: PendingSale): boolean {
  const state = readOffline(userId)
  if (state.pending.some((one) => one.input.clientOrderId === sale.input.clientOrderId)) {
    return true
  }
  return write(userId, { ...state, pending: [...state.pending, sale] }, true)
}

export function markSent(userId: string, clientOrderId: string, order: SentOrder): void {
  update(userId, (state) => {
    const sale = state.pending.find((one) => one.input.clientOrderId === clientOrderId)
    if (!sale) return state
    return {
      ...state,
      pending: state.pending.filter((one) => one !== sale),
      sent: [{ clientOrderId, offlineRef: sale.input.offlineRef, ...order }, ...state.sent].slice(
        0,
        SENT_KEPT,
      ),
    }
  })
}

interface SentOrder {
  orderId: string
  orderNumber: number
}

export function markFailed(userId: string, clientOrderId: string, problem: string): void {
  update(userId, (state) => ({
    ...state,
    pending: state.pending.map((one) =>
      one.input.clientOrderId === clientOrderId ? { ...one, status: 'failed', problem } : one,
    ),
  }))
}

/** Puts a refused sale back in line, to try once more. */
export function retryPending(userId: string, clientOrderId: string): void {
  update(userId, (state) => ({
    ...state,
    pending: state.pending.map((one) =>
      one.input.clientOrderId === clientOrderId
        ? { ...one, status: 'waiting', problem: null }
        : one,
    ),
  }))
}

/** Gives up on a sale for good: it will never be recorded. */
export function removePending(userId: string, clientOrderId: string): void {
  update(userId, (state) => ({
    ...state,
    pending: state.pending.filter((one) => one.input.clientOrderId !== clientOrderId),
  }))
}

/** The next offline code for this phone: "OFF-K7QM-0004". */
export function nextOfflineRef(): string {
  const count = Number(readStored('local', COUNTER_KEY) ?? '0')
  const next = (Number.isInteger(count) && count >= 0 ? count : 0) + 1
  writeStored('local', COUNTER_KEY, String(next))
  return offlineRef(deviceId(), next)
}

/** For tests: forget everything kept for a person. */
export function clearOffline(userId: string): void {
  removeStored('local', keyFor(userId))
  emit()
}
