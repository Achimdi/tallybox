import { useCallback, useSyncExternalStore } from 'react'
import type { Branch } from '@/api/types'
import { mainBranch } from '@/domain/branches'
import { useSessionUser } from '@/features/auth/session'
import { readStored, writeStored } from '@/lib/storage'
import { useBranches } from './api'

/**
 * Which branch this person is looking at and working in, remembered on this
 * device. One choice drives every screen: owners may look at "All branches"
 * (null), which reports, the dashboard and the order list add up; stock
 * screens and anything that changes stock always use one branch.
 *
 * A business with one branch never sees a choice, and every id here is null,
 * which means the main branch everywhere: such a shop works exactly as before.
 * Screens wait for `loading` to end before reading per-branch data.
 */

const ALL = 'all'
const keyFor = (userId: string) => `tb.branch.${userId}`
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith('tb.branch.')) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function storeBranchChoice(userId: string, branchId: string | null): void {
  writeStored('local', keyFor(userId), branchId ?? ALL)
  for (const listener of listeners) listener()
}

export interface BranchChoice {
  /** True until the branch list has loaded. */
  loading: boolean
  /** The branches this person can see: the main one first. */
  branches: Branch[]
  /** More than one branch: show branch pickers and branch names. */
  multi: boolean
  main: Branch | null
  /** What reports, the dashboard and the order list show. Null: every branch (owners). */
  viewBranch: Branch | null
  viewBranchId: string | null
  /** Where stock is shown: always one branch (the main one when "All" is chosen). */
  stockBranch: Branch | null
  stockBranchId: string | null
  /** Where sales, holds, restocks and counts happen: an open branch. */
  workBranch: Branch | null
  workBranchId: string | null
  choose: (branchId: string | null) => void
}

export function useBranchChoice(): BranchChoice {
  const user = useSessionUser()
  const query = useBranches()
  const stored = useSyncExternalStore(subscribe, () => readStored('local', keyFor(user.id)))
  const choose = useCallback(
    (branchId: string | null) => storeBranchChoice(user.id, branchId),
    [user.id],
  )

  const branches = query.data ?? []
  const multi = branches.length > 1
  const main = mainBranch(branches) ?? null
  // Only the main branch (or none known yet): ids stay null, which means the main branch.
  const onlyMain = branches.length === 0 || (branches.length === 1 && branches[0]!.isDefault)
  const chosen = branches.find((branch) => branch.id === stored) ?? null
  const fallback = main ?? branches[0] ?? null
  // Owners start on "All branches"; anyone else on the main branch (or their only one).
  const viewBranch = onlyMain
    ? null
    : multi
      ? (chosen ?? (user.role === 'owner' ? null : fallback))
      : fallback
  const stockBranch = onlyMain ? null : (viewBranch ?? fallback)
  const workBranch = onlyMain
    ? null
    : stockBranch?.active
      ? stockBranch
      : (branches.find((branch) => branch.active && branch.isDefault) ??
        branches.find((branch) => branch.active) ??
        null)

  return {
    loading: query.isPending,
    branches,
    multi,
    main,
    viewBranch,
    viewBranchId: viewBranch?.id ?? null,
    stockBranch,
    stockBranchId: stockBranch?.id ?? null,
    workBranch,
    workBranchId: workBranch?.id ?? null,
    choose,
  }
}

/**
 * A branch's name for showing, or null when the person sees only the main
 * branch (a single-branch business shows no branch names anywhere).
 */
export function branchNameOf(choice: Pick<BranchChoice, 'branches'>, branchId: string) {
  const onlyMain =
    choice.branches.length === 0 || (choice.branches.length === 1 && choice.branches[0]!.isDefault)
  if (onlyMain) return null
  return choice.branches.find((branch) => branch.id === branchId)?.name ?? 'Another branch'
}
