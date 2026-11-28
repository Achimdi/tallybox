import type { CartLine } from './orders'

/**
 * Shared supplies: stock counted by packaging or materials, like 300 ml bottles
 * used by several drinks. Each item chooses how its stock is counted:
 *   - its own stock (on by default),
 *   - shared supplies (off by default): each unit sold also uses whole numbers
 *     of one or more supplies,
 *   - both, or neither (not tracked, for example food made to order).
 *
 * Supplies are counted, never a limit: an item that uses them can always be
 * sold (only its own stock can stop a sale). When a supply runs short, a sale
 * takes what is counted and the count stops at 0, so it never goes negative
 * and a later restock owes nothing. The screens warn when a supply is low.
 *
 * Pure functions, used by the screens, the mock data layer and (in SQL) the
 * database, so every place agrees on what can be sold.
 */

export const SUPPLY_LIMITS = {
  nameMax: 80,
  unitMax: 20,
  maxUnitsPerSale: 1000,
  /** Supplies one item may use. */
  maxPerItem: 10,
} as const

export interface SupplyUse {
  supplyId: string
  /** Whole number, at least 1. */
  unitsPerSale: number
}

export interface SupplyFacts {
  id: string
  name: string
  unit: string | null
  quantity: number
  active: boolean
}

export interface SellableFacts {
  id: string
  name: string
  tracksOwnStock: boolean
  /** Own stock. Ignored when the item doesn't count its own stock. */
  quantity: number
  supplies: readonly SupplyUse[]
}

/** True when a list of supply uses is well formed: each supply once, whole counts in range. */
export function validSupplyUses(uses: readonly SupplyUse[]): boolean {
  if (uses.length > SUPPLY_LIMITS.maxPerItem) return false
  if (new Set(uses.map((use) => use.supplyId)).size !== uses.length) return false
  return uses.every(
    (use) =>
      typeof use.supplyId === 'string' &&
      use.supplyId !== '' &&
      Number.isInteger(use.unitsPerSale) &&
      use.unitsPerSale >= 1 &&
      use.unitsPerSale <= SUPPLY_LIMITS.maxUnitsPerSale,
  )
}

/** How many sales a supply covers, given units per sale. Archived or missing supplies cover none. */
function salesFromSupply(use: SupplyUse, suppliesById: ReadonlyMap<string, SupplyFacts>): number {
  const supply = suppliesById.get(use.supplyId)
  if (!supply || !supply.active) return 0
  return Math.floor(Math.max(0, supply.quantity) / use.unitsPerSale)
}

/**
 * How many of an item can be sold now: its own stock, if it counts it. Shared
 * supplies never limit a sale. Null when nothing limits it.
 */
export function availableToSell(
  item: Pick<SellableFacts, 'tracksOwnStock' | 'quantity'>,
): number | null {
  return item.tracksOwnStock ? Math.max(0, item.quantity) : null
}

/**
 * How many sales the counted supplies cover: for each supply the item uses,
 * supply quantity ÷ units per sale, rounded down, and the lowest of those.
 * Only for warnings ("Supplies low"), never a limit. Null when it uses none.
 */
export function suppliesCover(
  item: Pick<SellableFacts, 'supplies'>,
  suppliesById: ReadonlyMap<string, SupplyFacts>,
): number | null {
  let cover: number | null = null
  for (const use of item.supplies) {
    const fromSupply = salesFromSupply(use, suppliesById)
    cover = cover === null ? fromSupply : Math.min(cover, fromSupply)
  }
  return cover
}

/** What a cart needs from each supply, all lines added up. */
export function supplyNeeds(
  lines: readonly CartLine[],
  itemsById: ReadonlyMap<string, SellableFacts>,
): Map<string, number> {
  const needs = new Map<string, number>()
  for (const line of lines) {
    const item = itemsById.get(line.itemId)
    if (!item) continue
    for (const use of item.supplies) {
      needs.set(use.supplyId, (needs.get(use.supplyId) ?? 0) + line.quantity * use.unitsPerSale)
    }
  }
  return needs
}

/** How many more of an item fit in the cart: its own stock less what is in the cart. Null: no limit. */
export function roomInCart(
  itemId: string,
  lines: readonly CartLine[],
  itemsById: ReadonlyMap<string, SellableFacts>,
): number | null {
  const item = itemsById.get(itemId)
  if (!item) return 0
  if (!item.tracksOwnStock) return null
  const inCart = lines.find((line) => line.itemId === itemId)?.quantity ?? 0
  return Math.max(0, item.quantity - inCart)
}

export interface SupplyShortfall {
  supplyId: string
  name: string
  unit: string | null
  needed: number
  available: number
  /** The items in the cart that use this supply. */
  itemNames: string[]
}

/**
 * Supplies the cart uses more of than are counted, after adding up every line.
 * A warning only: the sale still goes through and the count stops at 0.
 */
export function supplyShortfalls(
  lines: readonly CartLine[],
  itemsById: ReadonlyMap<string, SellableFacts>,
  suppliesById: ReadonlyMap<string, SupplyFacts>,
): SupplyShortfall[] {
  const problems: SupplyShortfall[] = []
  for (const [supplyId, needed] of supplyNeeds(lines, itemsById)) {
    const supply = suppliesById.get(supplyId)
    const available = supply && supply.active ? Math.max(0, supply.quantity) : 0
    if (needed <= available) continue
    problems.push({
      supplyId,
      name: supply?.name ?? 'A supply',
      unit: supply?.unit ?? null,
      needed,
      available,
      itemNames: lines
        .map((line) => itemsById.get(line.itemId))
        .filter((item) => item?.supplies.some((use) => use.supplyId === supplyId))
        .map((item) => item!.name),
    })
  }
  return problems
}

/** "Coke", "Coke and Fanta", "Coke, Fanta and Apple juice". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** "300 ml bottle: 30 needed, 15 counted. Coke and Apple juice use it." */
export function describeSupplyShortfall(problem: SupplyShortfall): string {
  const left = problem.available === 0 ? 'none counted' : `${problem.available} counted`
  const users =
    problem.itemNames.length === 0
      ? ''
      : ` ${joinNames(problem.itemNames)} ${problem.itemNames.length === 1 ? 'uses' : 'use'} it.`
  return `${problem.name}: ${problem.needed} needed, ${left}.${users}`
}

/** One deduction from a supply, caused by one order line. Each becomes its own ledger entry. */
export interface SupplyDeduction {
  supplyId: string
  itemId: string
  quantity: number
}

/**
 * What a confirmed cart takes from each supply, line by line (each line's
 * supplies in id order, like the database). A supply gives only what is
 * counted: once it reaches 0 the rest of the sale takes nothing from it.
 * Lines that take nothing from a supply have no deduction.
 */
export function supplyDeductions(
  lines: readonly CartLine[],
  itemsById: ReadonlyMap<string, SellableFacts>,
  suppliesById: ReadonlyMap<string, SupplyFacts>,
): SupplyDeduction[] {
  const left = new Map<string, number>()
  const deductions: SupplyDeduction[] = []
  for (const line of lines) {
    const uses = [...(itemsById.get(line.itemId)?.supplies ?? [])].sort((a, b) =>
      a.supplyId < b.supplyId ? -1 : a.supplyId > b.supplyId ? 1 : 0,
    )
    for (const use of uses) {
      const counted =
        left.get(use.supplyId) ?? Math.max(0, suppliesById.get(use.supplyId)?.quantity ?? 0)
      const taken = Math.min(counted, line.quantity * use.unitsPerSale)
      left.set(use.supplyId, counted - taken)
      if (taken > 0)
        deductions.push({ supplyId: use.supplyId, itemId: line.itemId, quantity: taken })
    }
  }
  return deductions
}

/** How an item counts stock, in words, for item screens. */
export function stockModeLabel(item: {
  tracksOwnStock: boolean
  supplies: readonly unknown[]
}): string {
  const own = item.tracksOwnStock
  const shared = item.supplies.length > 0
  if (own && shared) return 'Own stock and shared supplies'
  if (own) return 'Own stock'
  if (shared) return 'Shared supplies'
  return 'Not counted'
}
