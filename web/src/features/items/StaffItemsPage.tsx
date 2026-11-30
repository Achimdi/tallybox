import { useMemo, useState } from 'react'
import { Button } from '@/components/Button'
import { FilterChips } from '@/components/FilterChips'
import { DataTable } from '@/components/DataTable'
import { ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { Toolbar, ToolbarGrow } from '@/components/Toolbar'
import { Money } from '@/components/Money'
import { SearchBar } from '@/components/SearchBar'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { useSessionUser } from '@/features/auth/session'
import { StockLabel } from './StockLabel'
import { categoriesOf, matchesSearch, useItems } from './api'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'

const ALL = '__all__'

/** Read-only item list for staff: what is sold, its price and how many are left. */
export default function StaffItemsPage() {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const choice = useBranchChoice()
  const items = useItems(choice.stockBranchId, { enabled: !choice.loading })
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState(ALL)

  const forSale = useMemo(() => (items.data ?? []).filter((item) => item.active), [items.data])
  const categories = [
    { value: ALL, label: 'All' },
    ...categoriesOf(forSale).map((name) => ({ value: name, label: name })),
  ]
  const shown = forSale.filter(
    (item) => (category === ALL || item.category === category) && matchesSearch(item.name, search),
  )

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Items" />
      <Toolbar>
        <ToolbarGrow>
          <SearchBar
            value={search}
            onChange={setSearch}
            label="Search items"
            placeholder="Search items"
          />
        </ToolbarGrow>
        <BranchPicker mode="stock" label="Stock at" className="w-full sm:w-56" />
      </Toolbar>
      {categories.length > 1 ? (
        <FilterChips
          label="Category"
          options={categories}
          value={category}
          onChange={setCategory}
        />
      ) : null}

      {items.isPending ? (
        <SkeletonList rows={6} label="Loading items" />
      ) : items.isError ? (
        <Panel>
          <ErrorState error={items.error} onRetry={() => void items.refetch()} />
        </Panel>
      ) : forSale.length === 0 ? (
        <Panel>
          <EmptyState title="No items yet" description="Ask the owner to add items." />
        </Panel>
      ) : shown.length === 0 ? (
        <Panel>
          <EmptyState
            title="No items match"
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('')
                  setCategory(ALL)
                }}
              >
                Clear filters
              </Button>
            }
          />
        </Panel>
      ) : (
        <DataTable
          caption="Items"
          rows={shown}
          rowKey={(item) => item.id}
          columns={[
            { key: 'name', header: 'Name', cell: (item) => item.name },
            {
              key: 'category',
              header: 'Category',
              from: 'lg',
              cell: (item) => <span className="text-ink-muted">{item.category ?? '—'}</span>,
            },
            {
              key: 'price',
              header: 'Price',
              align: 'right',
              cell: (item) => (
                <>
                  <Money minor={item.price} currency={currency} />
                  {item.unit ? (
                    <span className="text-label text-ink-muted"> per {item.unit}</span>
                  ) : null}
                </>
              ),
            },
            {
              key: 'stock',
              header: 'Stock',
              align: 'right',
              cell: (item) => <StockLabel item={item} />,
            },
          ]}
          mobileRow={(item) => (
            <ListItem
              wrap
              title={item.name}
              subtitle={
                <>
                  <Money minor={item.price} currency={currency} />
                  {item.unit ? ` per ${item.unit}` : ''}
                  {item.category ? ` · ${item.category}` : ''}
                </>
              }
              trailing={<StockLabel item={item} />}
            />
          )}
        />
      )}
    </div>
  )
}
