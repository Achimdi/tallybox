import type { Item } from '@/api/types'
import { Boxes, PackagePlus, Tags, Truck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button, ButtonLink } from '@/components/Button'
import { FilterChips } from '@/components/FilterChips'
import { ListGroup, ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { SearchBar } from '@/components/SearchBar'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { Can } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { StockLabel } from './StockLabel'
import { categoriesOf, matchesSearch, useItems } from './api'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'

type View = 'on_sale' | 'low' | 'archived'
const ALL = '__all__'

/** The owner's item list: search, category, low stock and archived. */
/**
 * Low when its own stock, or what its shared supplies cover, is at or below
 * the item's low-stock level. Uncounted items never are.
 */
function isLow(item: Item): boolean {
  return [item.available, item.suppliesCover].some(
    (count) => count !== null && count <= item.lowStockLevel,
  )
}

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

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title-lg text-ink">Items</h1>
        <div className="flex flex-wrap gap-2">
          <ButtonLink
            to="/owner/supplies"
            variant="secondary"
            leadingIcon={<Boxes aria-hidden="true" className="size-5" />}
          >
            Supplies
          </ButtonLink>
          <Can action="stock">
            <ButtonLink
              to="/owner/restock"
              variant="secondary"
              leadingIcon={<Truck aria-hidden="true" className="size-5" />}
            >
              Restock
            </ButtonLink>
          </Can>
          <Can action="owner">
            <ButtonLink
              to="/owner/items/new"
              leadingIcon={<PackagePlus aria-hidden="true" className="size-5" />}
            >
              Add item
            </ButtonLink>
          </Can>
        </div>
      </header>
      <BranchPicker mode="stock" hint="Stock shown is this branch's." />

      <SearchBar
        value={search}
        onChange={setSearch}
        label="Search items"
        placeholder="Search items"
      />
      <FilterChips label="Show" options={views} value={view} onChange={setView} />
      {categories.length > 2 ? (
        <FilterChips
          label="Category"
          options={categories}
          value={shownCategory}
          onChange={setCategory}
        />
      ) : null}
      {categoriesOf(all).length > 0 ? (
        <Can action="owner">
          <div>
            <ButtonLink
              to="/owner/items/categories"
              variant="ghost"
              leadingIcon={<Tags aria-hidden="true" className="size-5" />}
            >
              Rename or remove categories
            </ButtonLink>
          </div>
        </Can>
      ) : null}

      {items.isPending ? (
        <SkeletonList rows={6} label="Loading items" />
      ) : items.isError ? (
        <div className="rounded-card border border-line bg-surface-raised">
          <ErrorState error={items.error} onRetry={() => void items.refetch()} />
        </div>
      ) : all.length === 0 ? (
        <div className="rounded-card border border-line bg-surface-raised">
          <EmptyState
            title="No items yet"
            description="Add what you sell, with prices and stock."
            action={
              <Can action="owner">
                <ButtonLink to="/owner/items/new">Add item</ButtonLink>
              </Can>
            }
          />
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-card border border-line bg-surface-raised">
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
        </div>
      ) : (
        <ListGroup>
          {shown.map((item) => (
            <ListItem
              key={item.id}
              wrap
              to={`/owner/items/${item.id}`}
              title={item.name}
              subtitle={
                <>
                  <Money minor={item.price} currency={currency} />
                  {item.category ? ` · ${item.category}` : ''}
                </>
              }
              trailing={
                !item.active ? (
                  <StatusChip status="voided" label="Archived" />
                ) : (
                  <StockLabel item={item} />
                )
              }
            />
          ))}
        </ListGroup>
      )}
    </div>
  )
}
