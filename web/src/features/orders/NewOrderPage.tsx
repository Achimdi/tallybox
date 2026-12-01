import { CirclePause } from 'lucide-react'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Banner } from '@/components/Banner'
import { BottomSheet } from '@/components/BottomSheet'
import { Button, ButtonLink } from '@/components/Button'
import { CartBar } from '@/components/CartBar'
import { FilterChips } from '@/components/FilterChips'
import { ItemCard } from '@/components/ItemCard'
import { SearchBar } from '@/components/SearchBar'
import { Skeleton } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { Toolbar, ToolbarGrow } from '@/components/Toolbar'
import { cartCount } from '@/domain/orders'
import { useCan } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { categoriesOf, matchesSearch } from '@/features/items/api'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { branchNameOf, useBranchChoice } from '@/features/branches/selection'
import { useSellingData } from '@/features/offline/useSellingData'
import { formatDateTime } from '@/lib/dates'
import { DESKTOP_SCREEN, useMediaQuery } from '@/lib/useMediaQuery'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useHeldOrders } from './api'
import { CartPanel } from './CartPanel'
import { useCart } from './cartStore'
import { HeldOrdersList } from './HeldOrdersList'
import { capOrMax, sellingStock } from './stockRoom'

const ALL = '__all__'

/**
 * As many item cards as fit: two on most phones, one on very narrow screens,
 * smaller cards on desktops with a mouse.
 */
const GRID =
  'grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-3 ' +
  'md:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] ' +
  'desk:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] desk:gap-2.5'

const PANEL = 'rounded-card border border-line bg-surface-raised'

/**
 * Taking an order: find items, tap to add, then fill in payment and confirm.
 * Phones and tablets: items full width, cart in a sheet from the bar at the
 * bottom. Desktop: items on the left, the cart on the right with its total,
 * payment and Confirm always in view.
 * Held orders open from the top of the page, so a hold can be picked up again
 * right where it was made.
 */
export default function NewOrderPage() {
  const user = useSessionUser()
  const can = useCan()
  const currency = user.currencyCode ?? 'NGN'
  // Live items when online, at the branch being worked in; this phone's saved copy when offline.
  const choice = useBranchChoice()
  const selling = useSellingData(choice.workBranchId, { enabled: !choice.loading })
  const { cart, add } = useCart(user.id)
  const desktop = useMediaQuery(DESKTOP_SCREEN)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState(ALL)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [heldOpen, setHeldOpen] = useState(false)
  const online = useOnlineStatus()
  const held = useHeldOrders()
  const heldCount = held.data?.length ?? 0

  const sellingItems = selling.status === 'ready' ? selling.items : undefined
  const sellingSupplies = selling.status === 'ready' ? selling.supplies : []
  const sellingBranchId = selling.status === 'ready' ? selling.branchId : null
  const forSale = useMemo(() => (sellingItems ?? []).filter((item) => item.active), [sellingItems])
  const categories = useMemo(
    () => [
      { value: ALL, label: 'All' },
      ...categoriesOf(forSale).map((name) => ({ value: name, label: name })),
    ],
    [forSale],
  )
  const shown = forSale.filter(
    (item) => (category === ALL || item.category === category) && matchesSearch(item.name, search),
  )
  const inCart = new Map(cart.lines.map((line) => [line.itemId, line.quantity]))
  // What the cart may still take: own stock and shared supplies, with the cart counted.
  const stock = sellingStock(forSale, sellingSupplies, cart.lines)
  const total = cart.lines.reduce(
    (sum, line) =>
      sum + (forSale.find((item) => item.id === line.itemId)?.price ?? 0) * line.quantity,
    0,
  )

  let grid
  if (selling.status === 'loading') {
    grid = (
      <div role="status" className={GRID}>
        <span className="sr-only">Loading items</span>
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-32 rounded-card desk:h-24" />
        ))}
      </div>
    )
  } else if (selling.status === 'error' && !online) {
    grid = (
      <div className={PANEL}>
        <EmptyState
          title="This phone has no copy of your items yet"
          description="Selling offline needs one visit to New order while online, so the phone can keep your items and prices. Reconnect, then try again."
        />
      </div>
    )
  } else if (selling.status === 'error') {
    grid = (
      <div className={PANEL}>
        <ErrorState error={selling.error} onRetry={selling.retry} />
      </div>
    )
  } else if (forSale.length === 0) {
    grid = (
      <div className={PANEL}>
        <EmptyState
          title="No items to sell yet"
          description={
            can('owner')
              ? 'Add what you sell, with prices and stock.'
              : 'Ask the owner to add items.'
          }
          action={
            can('owner') ? <ButtonLink to="/owner/items/new">Add item</ButtonLink> : undefined
          }
        />
      </div>
    )
  } else if (shown.length === 0) {
    grid = (
      <div className={PANEL}>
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
      </div>
    )
  } else {
    grid = (
      <ul aria-label="Items" className={GRID}>
        {shown.map((item) => (
          <li key={item.id} className="flex">
            <ItemCard
              name={item.name}
              price={item.price}
              currency={currency}
              available={stock.capFor(item.id)}
              suppliesCover={item.suppliesCover}
              lowStockLevel={item.lowStockLevel}
              inCart={inCart.get(item.id) ?? 0}
              onAdd={() => add(item.id, capOrMax(stock.capFor(item.id)))}
            />
          </li>
        ))}
      </ul>
    )
  }

  const offlineCopy = selling.status === 'ready' && selling.fromSnapshot

  return (
    <div className="flex flex-col gap-4 pb-20 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6 lg:pb-0 2xl:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-labelledby="new-order-title" className="flex min-w-0 flex-col gap-4 desk:gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 id="new-order-title" className="text-title-lg text-ink">
            New order
          </h1>
          {heldCount > 0 ? (
            <Button
              variant="secondary"
              onClick={() => setHeldOpen(true)}
              leadingIcon={<CirclePause aria-hidden="true" className="icon text-ink-muted" />}
            >
              Held orders
              <span className="ml-1 rounded-full bg-surface-sunken px-2 text-label text-ink tabular-nums">
                {heldCount}
              </span>
            </Button>
          ) : null}
        </div>
        {selling.status === 'ready' && selling.fromSnapshot ? (
          <Banner
            tone="info"
            title={
              choice.multi && selling.branchId
                ? `Selling offline at ${branchNameOf({ branches: selling.branches }, selling.branchId)}`
                : 'Selling offline'
            }
            description={`From this phone's copy of your items${selling.savedAt ? `, saved ${formatDateTime(new Date(selling.savedAt), user.timezone ?? 'UTC')}` : ''}. Sales are kept here and sent when you're back online.`}
          />
        ) : null}
        <Toolbar>
          <ToolbarGrow>
            <SearchBar
              value={search}
              onChange={setSearch}
              label="Search items"
              placeholder="Search items"
            />
          </ToolbarGrow>
          {!offlineCopy && online ? (
            <BranchPicker mode="work" label="Selling at" className="w-full sm:w-56" />
          ) : null}
        </Toolbar>
        {categories.length > 1 ? (
          // One row that scrolls sideways, so the items start higher up.
          <FilterChips
            label="Category"
            options={categories}
            value={category}
            onChange={setCategory}
            className="md:flex-nowrap"
          />
        ) : null}
        {grid}
      </section>

      {desktop ? (
        // One scroll area; the total, payment and Confirm stay pinned at its foot.
        <aside
          aria-label="Cart and payment"
          className={`sticky top-[calc(5rem+var(--tb-sticky-top))] flex max-h-[calc(100dvh-6rem-var(--tb-sticky-top))] flex-col overflow-y-auto ${PANEL}`}
        >
          <h2 className="px-4 pt-4 pb-1 text-title text-ink">Cart</h2>
          <CartPanel items={forSale} supplies={sellingSupplies} branchId={sellingBranchId} pinned />
        </aside>
      ) : (
        <>
          {/* Rendered at the top of the page, so it stays pinned above the
              navigation bar however far the item list scrolls. */}
          {createPortal(
            <div className="no-print fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 px-4 md:bottom-[max(1rem,env(safe-area-inset-bottom))] md:left-20 md:px-6">
              <CartBar
                itemCount={cartCount(cart.lines)}
                total={total}
                currency={currency}
                onOpen={() => setSheetOpen(true)}
                className="md:mx-auto md:max-w-xl"
              />
            </div>,
            document.body,
          )}
          <BottomSheet open={sheetOpen} onOpenChange={setSheetOpen} title="Cart">
            <CartPanel
              items={forSale}
              supplies={sellingSupplies}
              branchId={sellingBranchId}
              onDone={() => setSheetOpen(false)}
            />
          </BottomSheet>
        </>
      )}
      <BottomSheet
        open={heldOpen}
        onOpenChange={setHeldOpen}
        title="Held orders"
        description="Resume one to carry on with it. A held order takes no stock until it is confirmed."
      >
        <HeldOrdersList onResume={() => setHeldOpen(false)} />
      </BottomSheet>
    </div>
  )
}
