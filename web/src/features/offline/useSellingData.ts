import { useEffect, useMemo } from 'react'
import type { Branch, BusinessSettings, Item, Supply } from '@/api/types'
import { mainBranch } from '@/domain/branches'
import { availableToSell, suppliesCover, supplyDeductions } from '@/domain/supplies'
import { useSessionUser } from '@/features/auth/session'
import { useBranches } from '@/features/branches/api'
import { useBusinessSettings } from '@/features/business/api'
import { useItems } from '@/features/items/api'
import { useSupplies } from '@/features/supplies/api'
import type { AppError } from '@/lib/errors'
import { toAppError } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { readOffline, saveSnapshot, useOfflineState, type PendingSale } from './offlineStore'

export type SellingData =
  | { status: 'loading' }
  | { status: 'error'; error: AppError; retry: () => void }
  | {
      status: 'ready'
      items: Item[]
      supplies: Supply[]
      settings: BusinessSettings
      /** Where this phone sells: the stock shown is this branch's. Null: the main branch. */
      branchId: string | null
      /** The business's branches, as far as known (for receipts). */
      branches: Branch[]
      /** The logo as a data URL when it was saved for offline receipts. */
      logoDataUrl: string | null
      /** True when selling from this phone's saved copy (offline). */
      fromSnapshot: boolean
      savedAt: string | null
    }

/**
 * What New order sells from: the live items, supplies and shop details when
 * online (saved on the phone each time, for offline), or the saved copy when
 * offline. Either way, the sales this phone made offline at the same branch
 * and hasn't sent yet are taken off the stock shown, so the phone never sells
 * what it already sold. Online it sells at `branchId` (null: the main branch);
 * offline, at the branch the saved copy was made for.
 */
export function useSellingData(
  branchId: string | null = null,
  { enabled = true }: { enabled?: boolean } = {},
): SellingData {
  const user = useSessionUser()
  const online = useOnlineStatus()
  const items = useItems(branchId, { enabled })
  const supplies = useSupplies(branchId, { enabled })
  const settings = useBusinessSettings()
  const branches = useBranches()
  const offline = useOfflineState(user.id)
  // The branch the live items and supplies are for.
  const liveBranchId = branchId ?? (branches.data ? (mainBranch(branches.data)?.id ?? null) : null)

  const live =
    items.data && supplies.data && settings.data
      ? { items: items.data, supplies: supplies.data, settings: settings.data }
      : null

  // Keep a fresh copy for offline selling whenever the live data changes.
  useEffect(() => {
    if (!live) return
    let cancelled = false
    void (async () => {
      const logo = await logoForOffline(user.id, live.settings.logoUrl)
      if (cancelled) return
      saveSnapshot(user.id, {
        savedAt: new Date().toISOString(),
        businessId: live.settings.id,
        branchId: liveBranchId,
        branches: branches.data ?? [],
        items: live.items,
        supplies: live.supplies,
        settings: live.settings,
        logoDataUrl: logo,
        logoSource: live.settings.logoUrl,
      })
    })()
    return () => {
      cancelled = true
    }
    // The objects change only when the data does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.data, supplies.data, settings.data, branches.data, liveBranchId, user.id])

  const failed = items.error ?? supplies.error ?? settings.error
  const snapshot =
    offline.snapshot &&
    offline.snapshot.businessId === (user.businessId ?? offline.snapshot.businessId)
      ? offline.snapshot
      : null
  const source = live
    ? {
        ...live,
        branchId: liveBranchId,
        branches: branches.data ?? snapshot?.branches ?? [],
        logoDataUrl: snapshot?.logoDataUrl ?? null,
        fromSnapshot: false,
        savedAt: null,
      }
    : snapshot && (!online || failed)
      ? {
          items: snapshot.items,
          supplies: snapshot.supplies,
          settings: snapshot.settings,
          branchId: snapshot.branchId ?? null,
          branches: snapshot.branches ?? [],
          logoDataUrl: snapshot.logoDataUrl,
          fromSnapshot: true,
          savedAt: snapshot.savedAt,
        }
      : null

  // Only this branch's unsent sales come off its stock. A sale kept without a
  // branch (from before branches) belongs to the main branch.
  const mainId = source ? (mainBranch(source.branches)?.id ?? null) : null
  const here = (branchId: string | null | undefined) => branchId ?? mainId ?? null
  const pendingHere = source
    ? offline.pending.filter((sale) => here(sale.input.branchId) === here(source.branchId))
    : []
  const adjusted = useMemo(
    () => (source ? afterPendingSales(source.items, source.supplies, pendingHere) : null),
    [source?.items, source?.supplies, offline.pending, source?.branchId, mainId], // eslint-disable-line react-hooks/exhaustive-deps
  )

  if (source && adjusted) return { status: 'ready', ...source, ...adjusted }
  if (failed && online) {
    return {
      status: 'error',
      error: toAppError(failed),
      retry: () => {
        void items.refetch()
        void supplies.refetch()
        void settings.refetch()
      },
    }
  }
  if (!online && !snapshot) {
    return {
      status: 'error',
      error: toAppError(new TypeError('Failed to fetch')),
      retry: () => undefined,
    }
  }
  return { status: 'loading' }
}

/**
 * Stock after this phone's unsent offline sales: own stock and supplies go
 * down by what those sales used, never below 0, and what can be sold and what
 * supplies cover are worked out again.
 */
export function afterPendingSales(
  items: readonly Item[],
  supplies: readonly Supply[],
  pending: readonly PendingSale[],
): { items: Item[]; supplies: Supply[] } {
  if (pending.length === 0) return { items: [...items], supplies: [...supplies] }
  const sold = new Map<string, number>()
  for (const sale of pending) {
    for (const line of sale.input.lines) {
      sold.set(line.itemId, (sold.get(line.itemId) ?? 0) + line.quantity)
    }
  }
  const itemsById = new Map(items.map((item) => [item.id, item]))
  const suppliesById = new Map(supplies.map((supply) => [supply.id, { ...supply }]))
  const lines = [...sold].map(([itemId, quantity]) => ({ itemId, quantity }))
  for (const deduction of supplyDeductions(lines, itemsById, suppliesById)) {
    const supply = suppliesById.get(deduction.supplyId)!
    supply.quantity = Math.max(0, supply.quantity - deduction.quantity)
  }
  const nextItems = items.map((item) => {
    const quantity = item.tracksOwnStock
      ? Math.max(0, item.quantity - (sold.get(item.id) ?? 0))
      : item.quantity
    const next = { ...item, quantity }
    return {
      ...next,
      available: availableToSell(next),
      suppliesCover: suppliesCover(next, suppliesById),
    }
  })
  return { items: nextItems, supplies: [...suppliesById.values()] }
}

/**
 * The logo as a data URL, for receipts made offline. Fetched again only when
 * the logo changed; on any problem the receipt simply has no logo offline.
 */
async function logoForOffline(userId: string, logoUrl: string | null): Promise<string | null> {
  if (!logoUrl) return null
  if (logoUrl.startsWith('data:')) return logoUrl
  const saved = readOffline(userId).snapshot
  if (saved?.logoSource === logoUrl && saved.logoDataUrl) return saved.logoDataUrl
  try {
    const response = await fetch(logoUrl, { mode: 'cors' })
    if (!response.ok) return null
    const blob = await response.blob()
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}
