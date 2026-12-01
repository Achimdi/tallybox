import { useMemo, useState } from 'react'
import type { AdminBusiness } from '@/api/types'
import { Button } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { FilterChips, type FilterOption } from '@/components/FilterChips'
import { ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SearchBar } from '@/components/SearchBar'
import { SkeletonList } from '@/components/Skeleton'
import { StatCard } from '@/components/StatCard'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { Toolbar, ToolbarGrow } from '@/components/Toolbar'
import { ResetDemoData } from '@/features/demo/ResetDemoData'
import { accessText, formatDay, statusChip } from './access'
import { useAdminBusinesses, usePlatformCounts } from './api'

type Filter = 'all' | 'active' | 'suspended' | 'ending_soon' | 'ended'

const FILTERS: Record<Filter, (business: AdminBusiness) => boolean> = {
  all: () => true,
  active: (business) => business.status === 'active' && business.accessFilter !== 'ended',
  suspended: (business) => business.status === 'suspended',
  ending_soon: (business) => business.accessFilter === 'ending_soon',
  ended: (business) => business.accessFilter === 'ended',
}

const FILTER_LABELS: Record<Filter, string> = {
  all: 'All',
  active: 'Active',
  suspended: 'Suspended',
  ending_soon: 'Ending soon',
  ended: 'Access ended',
}

function matchesSearch(business: AdminBusiness, search: string): boolean {
  const needle = search.trim().toLowerCase()
  if (!needle) return true
  return [
    business.name,
    business.businessCode,
    business.ownerEmail ?? '',
    business.ownerName ?? '',
  ].some((value) => value.toLowerCase().includes(needle))
}

/** Developer portal: every business, with filters and platform counts. */
export default function AdminBusinessesPage() {
  const businesses = useAdminBusinesses()
  const counts = usePlatformCounts()
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')

  const options = useMemo<FilterOption<Filter>[]>(
    () =>
      (Object.keys(FILTERS) as Filter[]).map((value) => ({
        value,
        label: FILTER_LABELS[value],
        ...(businesses.data ? { count: businesses.data.filter(FILTERS[value]).length } : {}),
      })),
    [businesses.data],
  )

  const shown = (businesses.data ?? []).filter(
    (business) => FILTERS[filter](business) && matchesSearch(business, search),
  )

  const status = (business: AdminBusiness) => {
    const chip = statusChip(business)
    return <StatusChip status={chip.status} label={chip.label} />
  }

  let list
  if (businesses.isPending) {
    list = <SkeletonList rows={4} label="Loading businesses" />
  } else if (businesses.isError) {
    list = (
      <Panel>
        <ErrorState error={businesses.error} onRetry={() => void businesses.refetch()} />
      </Panel>
    )
  } else if (businesses.data.length === 0) {
    list = (
      <Panel>
        <EmptyState
          title="No businesses yet"
          description="Generate an activation code and send it to your first client."
        />
      </Panel>
    )
  } else if (shown.length === 0) {
    list = (
      <Panel>
        <EmptyState
          title="No businesses match"
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setFilter('all')
                setSearch('')
              }}
            >
              Clear filters
            </Button>
          }
        />
      </Panel>
    )
  } else {
    list = (
      <DataTable
        caption="Businesses"
        rows={shown}
        rowKey={(business) => business.id}
        rowHref={(business) => `/admin/businesses/${business.id}`}
        columns={[
          {
            key: 'business',
            header: 'Business and owner',
            cell: (business) => (
              <span className="flex flex-col">
                <span>{business.name}</span>
                <span className="text-label font-normal break-all text-ink-muted">
                  {business.ownerEmail ?? 'No owner'}
                </span>
              </span>
            ),
          },
          {
            key: 'code',
            header: 'Code',
            className: 'text-ink-muted',
            cell: (business) => business.businessCode,
          },
          {
            key: 'registered',
            header: 'Registered',
            from: 'lg',
            className: 'whitespace-nowrap text-ink-muted',
            cell: (business) => formatDay(business.createdAt),
          },
          {
            key: 'access',
            header: 'Access',
            className: 'whitespace-nowrap text-ink-muted',
            cell: accessText,
          },
          { key: 'status', header: 'Status', cell: status },
        ]}
        mobileRow={(business) => (
          <ListItem
            wrap
            to={`/admin/businesses/${business.id}`}
            title={business.name}
            subtitle={`${business.businessCode} · ${business.ownerEmail ?? 'no owner'} · since ${formatDay(business.createdAt)} · ${accessText(business)}`}
            trailing={status(business)}
          />
        )}
      />
    )
  }

  return (
    <div className="flex flex-col gap-5 desk:gap-4">
      <PageHeader title="Businesses" />

      <section
        aria-label="Platform counts"
        className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6 desk:gap-2.5"
      >
        <StatCard label="Businesses" value={counts.data?.businesses ?? '–'} />
        <StatCard label="Suspended" value={counts.data?.suspended ?? '–'} />
        <StatCard label="Ending soon" value={counts.data?.endingSoon ?? '–'} />
        <StatCard label="Access ended" value={counts.data?.accessEnded ?? '–'} />
        <StatCard label="Staff accounts" value={counts.data?.staff ?? '–'} />
        <StatCard label="Unused codes" value={counts.data?.unusedCodes ?? '–'} />
      </section>

      <section aria-labelledby="all-businesses" className="flex flex-col gap-3">
        <h2 id="all-businesses" className="text-title text-ink">
          All businesses
        </h2>
        <Toolbar>
          <ToolbarGrow>
            <SearchBar
              value={search}
              onChange={setSearch}
              label="Search businesses"
              placeholder="Search by name, code or owner"
            />
          </ToolbarGrow>
          <FilterChips
            label="Filter businesses"
            options={options}
            value={filter}
            onChange={setFilter}
            className="min-w-0"
          />
        </Toolbar>
        {list}
      </section>

      <div className="flex justify-center pt-2">
        <ResetDemoData />
      </div>
    </div>
  )
}
