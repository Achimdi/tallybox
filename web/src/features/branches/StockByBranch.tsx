import { useQueries } from '@tanstack/react-query'
import { useApi } from '@/api/context'
import { SectionHeader } from '@/components/SectionHeader'
import { Skeleton } from '@/components/Skeleton'
import { useBranchChoice } from './selection'

/**
 * One item's own stock, or one supply, at every branch side by side. Shown
 * only in a business with more than one branch.
 */
export function StockByBranch({ itemId, supplyId }: { itemId?: string; supplyId?: string }) {
  const api = useApi()
  const choice = useBranchChoice()
  const lists = useQueries({
    queries: choice.branches.map((branch) =>
      itemId
        ? {
            queryKey: ['items', 'list', branch.id],
            queryFn: () => api.items.list(branch.id),
            staleTime: 15_000,
          }
        : {
            queryKey: ['supplies', 'list', branch.id],
            queryFn: () => api.supplies.list(branch.id),
            staleTime: 15_000,
          },
    ),
  })
  if (!choice.multi) return null

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="At each branch" />
      <ul className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface-raised px-4 shadow-soft">
        {choice.branches.map((branch, index) => {
          const list = lists[index]
          const entry = (list?.data as { id: string; quantity: number }[] | undefined)?.find(
            (candidate) => candidate.id === (itemId ?? supplyId),
          )
          return (
            <li
              key={branch.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 py-3"
            >
              <span className="min-w-0 text-body break-words text-ink">
                {branch.name}
                {branch.active ? '' : ' (closed)'}
              </span>
              {list?.isPending ? (
                <Skeleton className="h-5 w-10" />
              ) : list?.isError ? (
                <span className="text-label font-normal text-ink-muted">Couldn&apos;t load</span>
              ) : (
                <span className="text-body font-semibold text-ink tabular-nums">
                  {entry?.quantity ?? 0}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
