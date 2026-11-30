import type { Item } from '@/api/types'
import { Boxes, PackagePlus, Tags, Truck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button, ButtonLink } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { FilterChips } from '@/components/FilterChips'
import { ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SearchBar } from '@/components/SearchBar'
import { SegmentedControl } from '@/components/SegmentedControl'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { Toolbar, ToolbarGrow } from '@/components/Toolbar'
import { Can } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { StockLabel } from './StockLabel'
import { categoriesOf, matchesSearch, useItems } from './api'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'

type View = 'on_sale' | 'low' | 'archived'
const ALL = '__all__'

/**
 * Low when its own stock, or what its shared supplies cover, is at or below
 * the item's low-stock level. Uncounted items never are.
 */
function isLow(item: Item): boolean {
  return [item.available, item.suppliesCover].some(
    (count) => count !== null && count <= item.lowStockLevel,
  )
}

/** The owner's item list: search, on sale / low / archived, categories, a branch's stock. */
export default function OwnerItemsPage() {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const choice = useBranchChoice()
  const items = useItems(choice.stockBranchId, { enabled: !choice.loading })
  const [search, setSearch] = useState('')
  const [view, setView] = useState<View>('on_sale')
  const [category, setCategory] = useState(ALL)

  const all = useMemo(() => items.data ?? [], [items.data])
  const views = [
    {
      value: 'on_sale' as const,
      label: 'On sale',
      count: all.filter((item) => item.active).length,
    },
    {
      value: 'low' as const,
      label: 'Low stock',
      count: all.filter((item) => item.active && isLow(item)).length,
    },
    {
      value: 'archived' as const,
      label: 'Archived',
      count: all.filter((item) => !item.active).length,
    },
  ]
  const inView = all.filter(
    (item) => (view === 'archived' ? !item.active : item.active) && (view !== 'low' || isLow(item)),
  )
  // Only categories that have items here: one whose items were all archived
  // shows under Archived, not On sale.
  const names = categoriesOf(inView)
  const shownCategory = names.includes(category) ? category : ALL
  const categories = [
    { value: ALL, label: 'All categories' },
    ...names.map((name) => ({ value: name, label: name })),
  ]
  const shown = inView.filter(
    (item) =>
      (shownCategory === ALL || item.category === shownCategory) &&
      matchesSearch(item.name, search),
  )
  const stockOf = (item: Item) =>
    !item.active ? <StatusChip status="voided" label="Archived" /> : <StockLabel item={item} />

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Items"
        actions={
          <>
            <ButtonLink
              to="/owner/supplies"
              variant="secondary"
              leadingIcon={<Boxes aria-hidden="true" className="icon" />}
            >
              Supplies
            </ButtonLink>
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
                to="/owner/items/new"
                leadingIcon={<PackagePlus aria-hidden="true" className="icon" />}
              >
                Add item
              </ButtonLink>
            </Can>
          </>
        }
      />

      <Toolbar>
        <ToolbarGrow>
          <SearchBar
            value={search}
            onChange={setSearch}
            label="Search items"
            placeholder="Search items"
          />
        </ToolbarGrow>
        <SegmentedControl label="Show" options={views} value={view} onChange={setView} />
        <BranchPicker mode="stock" label="Stock at" className="w-full sm:w-56" />
      </Toolbar>

      {categories.length > 2 || categoriesOf(all).length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {categories.length > 2 ? (
            <FilterChips
              label="Category"
              options={categories}
              value={shownCategory}
              onChange={setCategory}
              className="min-w-0 md:flex-1"
            />
          ) : null}
          {categoriesOf(all).length > 0 ? (
            <Can action="owner">
              <ButtonLink
                to="/owner/items/categories"
                variant="ghost"
                size="sm"
                leadingIcon={<Tags aria-hidden="true" className="icon" />}
              >
                Rename or remove categories
              </ButtonLink>
            </Can>
          ) : null}
        </div>
      ) : null}

      {items.isPending ? (
        <SkeletonList rows={6} label="Loading items" />
      ) : items.isError ? (
        <Panel>
          <ErrorState error={items.error} onRetry={() => void items.refetch()} />
        </Panel>
      ) : all.length === 0 ? (
        <Panel>
          <EmptyState
            title="No items yet"
            description="Add what you sell, with prices and stock."
            action={
              <Can action="owner">
                <ButtonLink to="/owner/items/new">Add item</ButtonLink>
              </Can>
            }
          />
        </Panel>
      ) : shown.length === 0 ? (
        <Panel>
          <EmptyState
            title={
              view === 'archived'
                ? 'No archived items'
                : view === 'low'
                  ? 'Nothing is running low'
                  : 'No items match'
            }
            action={
              search || shownCategory !== ALL ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch('')
                    setCategory(ALL)
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        </Panel>
      ) : (
        <DataTable
          caption="Items"
          rows={shown}
          rowKey={(item) => item.id}
          rowHref={(item) => `/owner/items/${item.id}`}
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
                    <span className="text-label text-ink-muted"> / {item.unit}</span>
                  ) : null}
                </>
              ),
            },
            {
              key: 'stock',
              header: 'Stock',
              align: 'right',
              cell: stockOf,
            },
          ]}
          mobileRow={(item) => (
            <ListItem
              wrap
              to={`/owner/items/${item.id}`}
              title={item.name}
              subtitle={
                <>
                  <Money minor={item.price} currency={currency} />
                  {item.category ? ` · ${item.category}` : ''}
                </>
              }
              trailing={stockOf(item)}
            />
          )}
        />
      )}
    </div>
  )
}
