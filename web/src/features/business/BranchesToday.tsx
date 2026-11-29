import { useQueries } from '@tanstack/react-query'
import { Store } from 'lucide-react'
import { useApi } from '@/api/context'
import type { Branch } from '@/api/types'
import { ListGroup, ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { SectionHeader } from '@/components/SectionHeader'
import { Skeleton } from '@/components/Skeleton'
import { useSessionUser } from '@/features/auth/session'

/**
 * "All branches" on the dashboard: today's sales at each branch, best first,
 * each opening that branch's own page.
 */
export function BranchesToday({ branches }: { branches: readonly Branch[] }) {
  const api = useApi()
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const days = useQueries({
    queries: branches.map((branch) => ({
      queryKey: ['dashboard', branch.id],
      queryFn: () => api.reports.dashboard(branch.id),
    })),
  })

  const rows = branches
    .map((branch, index) => ({
      branch,
      day: days[index]?.data?.today,
      failed: days[index]?.isError ?? false,
    }))
    .sort((a, b) => (b.day?.sales ?? -1) - (a.day?.sales ?? -1))

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Branches today" />
      <ListGroup>
        {rows.map(({ branch, day, failed }) => (
          <ListItem
            key={branch.id}
            to={`/owner/branches/${branch.id}`}
            leading={<Store aria-hidden="true" className="size-5" />}
            title={branch.name}
            wrap
            subtitle={
              day
                ? `${day.orders} ${day.orders === 1 ? 'order' : 'orders'}${branch.active ? '' : ' · closed'}`
                : failed
                  ? "Today's figures couldn't load"
                  : branch.active
                    ? 'Loading…'
                    : 'Closed'
            }
            trailing={
              day ? (
                <Money minor={day.sales} currency={currency} className="font-semibold text-ink" />
              ) : failed ? null : (
                <Skeleton className="h-5 w-16" />
              )
            }
          />
        ))}
      </ListGroup>
    </section>
  )
}
