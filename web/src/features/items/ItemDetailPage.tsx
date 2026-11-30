import { Archive, Pencil, RotateCcw, Scale, Truck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import type { ItemSupplyUse, StockModeChange } from '@/api/types'
import { Banner } from '@/components/Banner'
import { BackLink } from '@/components/BackLink'
import { Button, ButtonLink } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Money } from '@/components/Money'
import { PageHeader } from '@/components/PageHeader'
import { SectionHeader } from '@/components/SectionHeader'
import { Skeleton } from '@/components/Skeleton'
import { ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { useToast } from '@/components/toast-context'
import { stockModeLabel } from '@/domain/supplies'
import { useCan } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { useMovements } from '@/features/stock/api'
import { MovementList } from '@/features/stock/MovementList'
import { useSupplies } from '@/features/supplies/api'
import { formatDateTime } from '@/lib/dates'
import { cn } from '@/lib/cn'
import { AppError } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import {
  useDeleteItem,
  useItemCosts,
  useItems,
  useSetItemArchived,
  useStockModeChanges,
} from './api'
import { DeleteForGood } from './DeleteForGood'
import { StockLabel } from './StockLabel'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'
import { StockByBranch } from '@/features/branches/StockByBranch'

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-label font-normal text-ink-muted">{label}</dt>
      <dd className="text-body text-ink">{children}</dd>
    </div>
  )
}

function describeMode(mode: { tracksOwnStock: boolean; supplies: ItemSupplyUse[] }): string {
  const label = stockModeLabel(mode)
  if (mode.supplies.length === 0) return label
  return `${label}: ${mode.supplies.map((use) => `${use.unitsPerSale} × ${use.name}`).join(', ')}`
}

function ModeChanges({ changes }: { changes: readonly StockModeChange[] }) {
  const user = useSessionUser()
  if (changes.length === 0) return null
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Changes to how stock is counted" />
      <ul className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface-raised shadow-soft">
        {changes.map((change) => (
          <li key={change.id} className="flex flex-col gap-0.5 px-4 py-3">
            <span className="text-body text-ink">
              {describeMode(change.before)} → {describeMode(change.after)}
            </span>
            <span className="text-caption text-ink-subtle">
              {change.changedByName} ·{' '}
              {formatDateTime(new Date(change.changedAt), user.timezone ?? 'UTC')}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** One item: prices, how its stock is counted, actions, and every stock change it has had. */
export default function ItemDetailPage() {
  const { itemId = '' } = useParams()
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const toast = useToast()
  const online = useOnlineStatus()
  const choice = useBranchChoice()
  const items = useItems(choice.stockBranchId, { enabled: !choice.loading })
  const can = useCan()
  const costs = useItemCosts({ enabled: can('owner') })
  const supplies = useSupplies(choice.stockBranchId, { enabled: !choice.loading })
  const history = useMovements(
    { itemId, ...(choice.stockBranchId ? { branchId: choice.stockBranchId } : {}) },
    { enabled: !choice.loading && can('view_stock') },
  )
  const modeChanges = useStockModeChanges(itemId, { enabled: can('owner') })
  const setArchived = useSetItemArchived()
  const deleteItem = useDeleteItem()
  const [confirming, setConfirming] = useState(false)

  if (items.isPending) {
    return (
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading item</span>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-40 w-full rounded-card" />
      </div>
    )
  }
  const item = items.data?.find((candidate) => candidate.id === itemId)
  if (items.isError || !item) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink to="/owner/items" label="Items" />
        <ErrorState
          headingLevel={1}
          error={items.error ?? new AppError('not_found')}
          {...(items.isError ? { onRetry: () => void items.refetch() } : {})}
        />
      </div>
    )
  }

  const cost = costs.data?.[item.id]
  const margin =
    cost !== undefined && item.price > 0
      ? Math.round(((item.price - cost) / item.price) * 100)
      : null
  const supplyLeft = (supplyId: string) =>
    supplies.data?.find((supply) => supply.id === supplyId)?.quantity

  const toggleArchived = () => {
    setArchived.mutate(
      { itemId: item.id, archived: item.active },
      {
        onSuccess: () =>
          toast({ title: item.active ? 'Item archived' : 'Item restored', tone: 'success' }),
        onSettled: () => setConfirming(false),
      },
    )
  }

  // The everyday actions sit in the header: two by two on phones, in a row on wider screens.
  const actions = (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
      {can('owner') ? (
        <ButtonLink
          to={`/owner/items/${item.id}/edit`}
          variant="secondary"
          leadingIcon={<Pencil aria-hidden="true" className="icon" />}
        >
          Edit
        </ButtonLink>
      ) : null}
      {can('stock') && item.active && item.tracksOwnStock ? (
        <ButtonLink
          to={`/owner/restock?item=${item.id}`}
          variant="secondary"
          leadingIcon={<Truck aria-hidden="true" className="icon" />}
        >
          Restock
        </ButtonLink>
      ) : null}
      {/* Archived stock can still be counted, for example down to zero. */}
      {can('stock') && item.tracksOwnStock ? (
        <ButtonLink
          to={`/owner/items/${item.id}/adjust`}
          variant="secondary"
          leadingIcon={<Scale aria-hidden="true" className="icon" />}
        >
          Adjust
        </ButtonLink>
      ) : null}
      {can('owner') ? (
        <Button
          variant="secondary"
          onClick={() => (item.active ? setConfirming(true) : toggleArchived())}
          disabled={!online}
          loading={setArchived.isPending && !confirming}
          leadingIcon={
            item.active ? (
              <Archive aria-hidden="true" className="icon" />
            ) : (
              <RotateCcw aria-hidden="true" className="icon" />
            )
          }
        >
          {item.active ? 'Archive' : 'Restore'}
        </Button>
      ) : null}
    </div>
  )
  const showHistory =
    can('view_stock') && (item.tracksOwnStock || (history.data?.pages[0]?.total ?? 0) > 0)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <PageHeader
        back={{ to: '/owner/items', label: 'Items' }}
        title={item.name}
        meta={
          <>
            {item.active ? (
              <StockLabel item={item} chip />
            ) : (
              <StatusChip status="voided" label="Archived" />
            )}
            {item.category ? (
              <span className="text-label font-normal text-ink-muted">{item.category}</span>
            ) : null}
          </>
        }
        actions={actions}
      />

      {!item.active ? (
        <Banner
          tone="info"
          title="This item is archived"
          description="It can't be sold and staff don't see it. Its history and stock are kept. Restore it to sell it again."
        />
      ) : null}

      <div
        className={cn(
          'grid grid-cols-1 items-start gap-5',
          showHistory && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]',
        )}
      >
        <div className="flex min-w-0 flex-col gap-5">
          <BranchPicker mode="stock" hint="Stock and history shown are this branch's." />
          <section
            aria-label="Details"
            className="rounded-card border border-line bg-surface-raised p-4 desk:p-5"
          >
            <dl className="grid grid-cols-2 gap-4">
              <Detail label="Selling price">
                <Money minor={item.price} currency={currency} className="font-semibold" />
                {item.unit ? <span className="text-ink-muted"> per {item.unit}</span> : null}
              </Detail>
              {can('owner') ? (
                <Detail label="Cost price">
                  {cost !== undefined ? (
                    <Money minor={cost} currency={currency} />
                  ) : (
                    <span className="text-ink-muted">Not set</span>
                  )}
                  {margin !== null ? (
                    <span className="text-ink-muted"> · {margin}% margin</span>
                  ) : null}
                </Detail>
              ) : null}
              <Detail label="Stock counted by">{stockModeLabel(item)}</Detail>
              <Detail label="Can be sold now">
                <span className="tabular-nums">
                  {item.available === null ? 'No limit' : item.available}
                </span>
              </Detail>
              {item.suppliesCover !== null ? (
                <Detail label="Supplies cover">
                  <span className="tabular-nums">
                    {item.suppliesCover === 1 ? '1 sale' : `${item.suppliesCover} sales`}
                  </span>
                  <span className="text-ink-muted"> · never stops a sale</span>
                </Detail>
              ) : null}
              {item.tracksOwnStock ? (
                <Detail label="Own stock">
                  <span className="tabular-nums">{item.quantity}</span>
                </Detail>
              ) : null}
              <Detail label="Low-stock level">
                <span className="tabular-nums">{item.lowStockLevel}</span>
              </Detail>
            </dl>
            {item.supplies.length > 0 ? (
              <div className="mt-4 border-t border-line pt-4">
                <p className="text-label font-normal text-ink-muted">Each one sold uses</p>
                <ul className="mt-1 flex flex-col gap-1">
                  {item.supplies.map((use) => (
                    <li key={use.supplyId} className="text-body text-ink">
                      {use.unitsPerSale} ×{' '}
                      <Link
                        to={`/owner/supplies/${use.supplyId}`}
                        className="font-semibold text-primary underline"
                      >
                        {use.name}
                      </Link>
                      {supplyLeft(use.supplyId) !== undefined ? (
                        <span className="text-ink-muted tabular-nums">
                          {' '}
                          · {supplyLeft(use.supplyId)} left
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
          {item.tracksOwnStock ? <StockByBranch itemId={item.id} /> : null}
          {can('owner') ? <ModeChanges changes={modeChanges.data ?? []} /> : null}
        </div>

        {showHistory ? (
          <section className="flex min-w-0 flex-col gap-3">
            <SectionHeader title="Stock history" />
            <MovementList movements={history} showItem={false} emptyTitle="No stock changes yet" />
          </section>
        ) : null}
      </div>

      {can('owner') && !item.active ? (
        <DeleteForGood
          kind="item"
          name={item.name}
          home="/owner/items"
          remove={() => deleteItem.mutateAsync(item.id)}
          busy={deleteItem.isPending}
        />
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive ${item.name}?`}
        description="It stops being sold and staff no longer see it. Its history and stock are kept, and you can restore it at any time."
        confirmLabel="Archive"
        loading={setArchived.isPending}
        onConfirm={toggleArchived}
      />
    </div>
  )
}
