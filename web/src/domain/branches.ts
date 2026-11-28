/**
 * Branches: one business, several locations.
 *
 * Every business has a main branch, which is always open; anything saved
 * without a branch belongs to it. More branches are switched on per business
 * by Tallybox, up to a limit of open branches. A branch is closed, never
 * deleted, so its sales and stock history stay.
 *
 * The database applies the same rules (supabase/migrations/..._branches.sql).
 */

export const BRANCH_LIMITS = {
  nameMax: 80,
  codeMin: 2,
  codeMax: 20,
  addressMax: 200,
  phoneMax: 30,
  /** The highest limit Tallybox can set for one business. */
  maxBranches: 100,
} as const

/** Lowercase letters, digits and hyphens, 2 to 20, no hyphen at either end. */
export const BRANCH_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{0,18}[a-z0-9]$/

export function normalizeBranchCode(value: string): string {
  return value.trim().toLowerCase()
}

export function isValidBranchCode(code: string): boolean {
  return BRANCH_CODE_PATTERN.test(code)
}

/** A short code from a branch name, for the owner to accept or change: "Lekki Phase 1" → "lekki-phase-1". */
export function suggestBranchCode(name: string): string {
  const code = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BRANCH_LIMITS.codeMax)
    .replace(/-+$/g, '')
  return code
}

export function isValidMaxBranches(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= BRANCH_LIMITS.maxBranches
  )
}

export interface BranchFacts {
  id: string
  name: string
  isDefault: boolean
  active: boolean
}

/** The main branch first, then by name. */
export function sortBranches<T extends BranchFacts>(branches: readonly T[]): T[] {
  return [...branches].sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
  )
}

/** The business's main branch. Every business has exactly one. */
export function mainBranch<T extends BranchFacts>(branches: readonly T[]): T | undefined {
  return branches.find((branch) => branch.isDefault)
}

/**
 * Whether one more branch may be opened (added, or reopened): branches must be
 * switched on, and fewer than the limit open.
 */
export function canOpenBranch(
  limits: { enabled: boolean; maxBranches: number },
  branches: readonly BranchFacts[],
  { adding }: { adding: boolean },
): 'ok' | 'branches_not_enabled' | 'branch_limit' {
  if (adding && !limits.enabled) return 'branches_not_enabled'
  const open = branches.filter((branch) => branch.active).length
  return open >= limits.maxBranches ? 'branch_limit' : 'ok'
}
