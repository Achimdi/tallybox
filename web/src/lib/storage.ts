/**
 * Safe wrappers around localStorage and sessionStorage.
 *
 * Browser storage can be blocked (private windows, strict settings), and then
 * every call throws. These never throw: they just behave as if nothing is stored.
 *
 * Store small preferences here (a remembered business code, a dismissed hint),
 * never passwords. The one place that keeps business data is offline selling
 * (features/offline), which needs a copy of the items and the unsent sales.
 */

type StorageKind = 'local' | 'session'

function storageFor(kind: StorageKind): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null
  }
}

export function readStored(kind: StorageKind, key: string): string | null {
  try {
    return storageFor(kind)?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function writeStored(kind: StorageKind, key: string, value: string): void {
  try {
    storageFor(kind)?.setItem(key, value)
  } catch {
    // Storage is full or blocked. The preference just won't be remembered.
  }
}

/** Like writeStored, but says whether it was really kept (false when full or blocked). */
export function writeStoredChecked(kind: StorageKind, key: string, value: string): boolean {
  try {
    const storage = storageFor(kind)
    if (!storage) return false
    storage.setItem(key, value)
    return storage.getItem(key) === value
  } catch {
    return false
  }
}

export function removeStored(kind: StorageKind, key: string): void {
  try {
    storageFor(kind)?.removeItem(key)
  } catch {
    // Nothing to do.
  }
}
