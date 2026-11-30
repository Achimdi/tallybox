import { Boxes, Plus, Truck } from 'lucide-react'
import { useState } from 'react'
import type { Supply } from '@/api/types'
import { ButtonLink } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SegmentedControl } from '@/components/SegmentedControl'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { Toolbar } from '@/components/Toolbar'
import { joinNames } from '@/domain/supplies'
import { Can } from '@/features/auth/permissions'
import { stockStatus } from '@/lib/stock'
import { useSupplies } from './api'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'

type View = 'in_use' | 'low' | 'archived'

export function SupplyStock({
  supply,
}: {
  supply: Pick<Supply, 'quantity' | 'lowStockLevel' | 'unit'>
}) {
  const status = stockStatus(supply.quantity, supply.lowStockLevel)
  if (status === 'in_stock') {
    return (
      <span className="text-label font-normal text-ink-muted tabular-nums">
        {supply.quantity} {supply.unit ? `${supply.unit}s` : 'in stock'}
      </span>
    )
  }
  return (
    <StatusChip
      status={status}
      label={status === 'out_of_stock' ? 'Out of stock' : `Low: ${supply.quantity} left`}
    />
  )
}

/**
 * Shared supplies: packaging or materials that several items use, like 300 ml
 * bottles for every drink. Selling one of those items uses some of each.
 */
export default function SuppliesPage() {
  const choice = useBranchChoice()
  const supplies = useSupplies(choice.stockBranchId, { enabled: !choice.loading })
  const [view, setView] = useState<View>('in_use')
  const all = supplies.data ?? []
  const low = (supply: Supply) => supply.active && supply.quantity <= supply.lowStockLevel
  const views = [
    {
      value: 'in_use' as const,
      label: 'In use',
      count: all.filter((supply) => supply.active).length,
    },
    { value: 'low' as const, label: 'Low', count: all.filter(low).length },
    {
      value: 'archived' as const,
      label: 'Archived',
      count: all.filter((supply) => !supply.active).length,
    },
  ]
  const shown = all.filter((supply) =>
    view === 'archived' ? !supply.active : view === 'low' ? low(supply) : supply.active,
  )

  let body
  if (supplies.isPending) {
    body = <SkeletonList rows={3} label="Loading supplies" />
  } else if (supplies.isError) {
    body = (
      <Panel>
        <ErrorState error={supplies.error} onRetry={() => void supplies.refetch()} />
      </Panel>
    )
  } else if (all.length === 0) {
    body = (
      <Panel>
        <EmptyState
          title="No supplies yet"
          description="Add a supply when several items share packaging or materials, for example 300 ml bottles used by every drink. Then choose it on each item."
          action={
            <Can action="owner">
              <ButtonLink to="/owner/supplies/new">Add supply</ButtonLink>
            </Can>
          }
        />
      </Panel>
    )
  } else if (shown.length === 0) {
    body = (
      <Panel>
        <EmptyState title={view === 'low' ? 'Nothing is running low' : 'No archived supplies'} />
      </Panel>
    )
  } else {
    const usedBy = (supply: Supply) =>
      supply.usedBy.length === 0
        ? 'Not used by any item yet'
        : `Used by ${joinNames(supply.usedBy.map((use) => use.name))}`
    const stockOf = (supply: Supply) =>
      supply.active ? (
        <SupplyStock supply={supply} />
      ) : (
        <StatusChip status="voided" label="Archived" />
      )
    body = (
      <DataTable
        caption="Supplies"
        rows={shown}
        rowKey={(supply) => supply.id}
        rowHref={(supply) => `/owner/supplies/${supply.id}`}
        columns={[
          { key: 'name', header: 'Name', cell: (supply) => supply.name },
          {
            key: 'used',
            header: 'Used by',
            cell: (supply) => <span className="text-ink-muted">{usedBy(supply)}</span>,
          },
          { key: 'stock', header: 'Stock', align: 'right', cell: stockOf },
        ]}
        mobileRow={(supply) => (
          <ListItem
            wrap
            to={`/owner/supplies/${supply.id}`}
            leading={<Boxes aria-hidden="true" className="icon" />}
            title={supply.name}
            subtitle={usedBy(supply)}
            trailing={stockOf(supply)}
          />
        )}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={{ to: '/owner/items', label: 'Items' }}
        title="Supplies"
        subtitle="Stock shared by several items, like bottles and caps."
        actions={
          <>
            <Can action="stock">
              <ButtonLink
                to="/owner/restock"
                variant="secondary"
                leadingIcon={<Truck aria-hidden="true" className="icon" />}
              >
                Restock
              </ButtonLink>
            </Can>
            <Can action="owner">
              <ButtonLink
                to="/owner/supplies/new"
                leadingIcon={<Plus aria-hidden="true" className="icon" />}
              >
                Add supply
              </ButtonLink>
            </Can>
          </>
        }
      />
      <Toolbar>
        {all.length > 0 ? (
          <SegmentedControl label="Show" options={views} value={view} onChange={setView} />
        ) : null}
        <BranchPicker mode="stock" label="Stock at" className="w-full sm:w-56" />
      </Toolbar>
      {body}
    </div>
  )
}
