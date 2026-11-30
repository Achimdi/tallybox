import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApi } from '@/api/context'
import type { ItemInput } from '@/api/types'

export const ITEMS_KEY = ['items'] as const
const COSTS_KEY = ['items', 'costs'] as const

/** Options for reading stock at a branch: wait until the branch is known. */
export interface StockQueryOptions {
  enabled?: boolean
}

/**
 * The item list with a branch's stock (null: the main branch), kept in memory
 * while selling. Refreshed when the screen regains focus and after every
 * change, so stock shown is close to live. The server checks stock again when
 * an order is confirmed.
 */
export function useItems(
  branchId: string | null = null,
  { enabled = true }: StockQueryOptions = {},
) {
  const api = useApi()
  return useQuery({
    queryKey: [...ITEMS_KEY, 'list', branchId ?? 'main'],
    queryFn: () => api.items.list(branchId),
    staleTime: 15_000,
    enabled,
  })
}

/** Owner only: cost prices by item id. */
export function useItemCosts({ enabled = true }: StockQueryOptions = {}) {
  const api = useApi()
  return useQuery({ queryKey: COSTS_KEY, queryFn: () => api.items.costs(), enabled })
}

/** Everything that depends on items: lists, costs, the ledger and the dashboard. */
export function useRefreshStock() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ITEMS_KEY }),
      queryClient.invalidateQueries({ queryKey: ['supplies'] }),
      queryClient.invalidateQueries({ queryKey: ['stock'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['stock-mode'] }),
    ])
}

/** Owner only: every change to how an item counts stock. */
export function useStockModeChanges(itemId: string, { enabled = true }: StockQueryOptions = {}) {
  const api = useApi()
  return useQuery({
    enabled,
    queryKey: ['stock-mode', itemId],
    queryFn: () => api.items.stockModeChanges(itemId),
  })
}

export function useUpsertItem() {
  const api = useApi()
  const refresh = useRefreshStock()
  return useMutation({
    mutationFn: (input: ItemInput) => api.items.upsert(input),
    onSettled: refresh,
  })
}

export function useSetItemArchived() {
  const api = useApi()
  const refresh = useRefreshStock()
  return useMutation({
    mutationFn: ({ itemId, archived }: { itemId: string; archived: boolean }) =>
      archived ? api.items.archive(itemId) : api.items.restore(itemId),
    onSettled: refresh,
  })
}

/** Category names in use, sorted, for filter chips. */
export function categoriesOf(items: readonly { category: string | null }[]): string[] {
  return [
    ...new Set(items.map((item) => item.category).filter((value): value is string => !!value)),
  ].sort((a, b) => a.localeCompare(b))
}

export function matchesSearch(name: string, search: string): boolean {
  const needle = search.trim().toLowerCase()
  return needle === '' || name.toLowerCase().includes(needle)
}

/** Owner only: deletes an archived item for good. */
export function useDeleteItem() {
  const api = useApi()
  const refresh = useRefreshStock()
  return useMutation({
    mutationFn: (itemId: string) => api.items.delete(itemId),
    // Refreshed in the background, so the page can leave before its record vanishes.
    onSettled: () => {
      void refresh()
    },
  })
}

/**
 * Owner only: renames a category on every item in it (merging it into a
 * category of that name), or removes it when `to` is empty.
 */
export function useRenameCategory() {
  const api = useApi()
  const refresh = useRefreshStock()
  return useMutation({
    mutationFn: (input: { from: string; to: string }) => api.items.renameCategory(input),
    onSettled: refresh,
  })
}
