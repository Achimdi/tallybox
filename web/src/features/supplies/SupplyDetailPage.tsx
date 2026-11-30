import { Archive, Pencil, RotateCcw, Scale, Truck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { Banner } from '@/components/Banner'
import { BackLink } from '@/components/BackLink'
import { Button, ButtonLink } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ListGroup, ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { PageHeader } from '@/components/PageHeader'
import { SectionHeader } from '@/components/SectionHeader'
import { Skeleton } from '@/components/Skeleton'
import { ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { useToast } from '@/components/toast-context'
import { useCan } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { useMovements } from '@/features/stock/api'
import { MovementList } from '@/features/stock/MovementList'
import { cn } from '@/lib/cn'
import { AppError, toAppError, userMessage } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useDeleteSupply, useSetSupplyArchived, useSupplies, useSupplyCosts } from './api'
import { DeleteForGood } from '@/features/items/DeleteForGood'
import { SupplyStock } from './SuppliesPage'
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

/** One supply: how much is left, which items use it, actions, and its full history. */
export default function SupplyDetailPage() {
  const { supplyId = '' } = useParams()
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const toast = useToast()
  const online = useOnlineStatus()
  const choice = useBranchChoice()
  const supplies = useSupplies(choice.stockBranchId, { enabled: !choice.loading })
  const can = useCan()
  const costs = useSupplyCosts({ enabled: can('owner') })
  const history = useMovements(
    { supplyId, ...(choice.stockBranchId ? { branchId: choice.stockBranchId } : {}) },
    { enabled: !choice.loading && can('view_stock') },
  )
  const setArchived = useSetSupplyArchived()
  const deleteSupply = useDeleteSupply()
  const [confirming, setConfirming] = useState(false)

  if (supplies.isPending) {
    return (
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading supply</span>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-40 w-full rounded-card" />
      </div>
    )
  }
  const supply = supplies.data?.find((candidate) => candidate.id === supplyId)
  if (supplies.isError || !supply) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink to="/owner/supplies" label="Supplies" />
        <ErrorState headingLevel={1} error={supplies.error ?? new AppError('not_found')} />
      </div>
    )
  }

  const cost = costs.data?.[supply.id]
  const toggle = () => {
    setArchived.mutate(
      { supplyId: supply.id, archived: supply.active },
      {
        onSuccess: () =>
          toast({ title: supply.active ? 'Supply archived' : 'Supply restored', tone: 'success' }),
        onError: (thrown) => {
          const message = userMessage(toAppError(thrown))
          toast({ title: message.title, description: message.description, tone: 'error' })
        },
        onSettled: () => setConfirming(false),
      },
    )
  }

  const actions = (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
      {can('owner') ? (
        <ButtonLink
          to={`/owner/supplies/${supply.id}/edit`}
          variant="secondary"
          leadingIcon={<Pencil aria-hidden="true" className="icon" />}
        >
          Edit
        </ButtonLink>
      ) : null}
      {can('stock') && supply.active ? (
        <ButtonLink
          to={`/owner/restock?supply=${supply.id}`}
          variant="secondary"
          leadingIcon={<Truck aria-hidden="true" className="icon" />}
        >
          Restock
        </ButtonLink>
      ) : null}
      {/* Archived stock can still be counted, for example down to zero. */}
      {can('stock') ? (
        <ButtonLink
          to={`/owner/supplies/${supply.id}/adjust`}
          variant="secondary"
          leadingIcon={<Scale aria-hidden="true" className="icon" />}
        >
          Adjust
        </ButtonLink>
      ) : null}
      {can('owner') ? (
        <Button
          variant="secondary"
          onClick={() => (supply.active ? setConfirming(true) : toggle())}
          disabled={!online}
          loading={setArchived.isPending && !confirming}
          leadingIcon={
            supply.active ? (
              <Archive aria-hidden="true" className="icon" />
            ) : (
              <RotateCcw aria-hidden="true" className="icon" />
            )
          }
        >
          {supply.active ? 'Archive' : 'Restore'}
        </Button>
      ) : null}
    </div>
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <PageHeader
        back={{ to: '/owner/supplies', label: 'Supplies' }}
        title={supply.name}
        meta={
          supply.active ? (
            <SupplyStock supply={supply} />
          ) : (
            <StatusChip status="voided" label="Archived" />
          )
        }
        actions={actions}
      />

      {!supply.active ? (
        <Banner
          tone="info"
          title="This supply is archived"
          description="Items can't use it. Its history is kept. Restore it to use it again."
        />
      ) : null}

      <div
        className={cn(
          'grid grid-cols-1 items-start gap-5',
          can('view_stock') && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]',
        )}
      >
        <div className="flex min-w-0 flex-col gap-5">
          <BranchPicker mode="stock" hint="Stock and history shown are this branch's." />
          <section
            aria-label="Details"
            className="rounded-card border border-line bg-surface-raised p-4 desk:p-5"
          >
            <dl className="grid grid-cols-2 gap-4">
              <Detail label="In stock">
                <span className="tabular-nums">{supply.quantity}</span>
                {supply.unit ? <span className="text-ink-muted"> {supply.unit}s</span> : null}
              </Detail>
              <Detail label="Low-stock level">
                <span className="tabular-nums">{supply.lowStockLevel}</span>
              </Detail>
              {can('owner') ? (
                <Detail label="Cost price">
                  {cost !== undefined ? (
                    <Money minor={cost} currency={currency} />
                  ) : (
                    <span className="text-ink-muted">Not set</span>
                  )}
                </Detail>
              ) : null}
            </dl>
          </section>
          <StockByBranch supplyId={supply.id} />

          <section className="flex flex-col gap-3">
            <SectionHeader title="Used by" />
            {supply.usedBy.length === 0 ? (
              <p className="text-body text-ink-muted">
                No item uses it yet. Edit an item and turn on &ldquo;Use shared supplies&rdquo; to
                choose it.
              </p>
            ) : (
              <ListGroup>
                {supply.usedBy.map((use) => (
                  <ListItem
                    key={use.itemId}
                    to={`/owner/items/${use.itemId}`}
                    title={use.name}
                    subtitle={`Uses ${use.unitsPerSale} per sale`}
                  />
                ))}
              </ListGroup>
            )}
          </section>
        </div>

        {can('view_stock') ? (
          <section className="flex min-w-0 flex-col gap-3">
            <SectionHeader title="Stock history" />
            <MovementList movements={history} showItem={false} emptyTitle="No stock changes yet" />
          </section>
        ) : null}
      </div>

      {can('owner') && !supply.active ? (
        <DeleteForGood
          kind="supply"
          name={supply.name}
          home="/owner/supplies"
          remove={() => deleteSupply.mutateAsync(supply.id)}
          busy={deleteSupply.isPending}
        />
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive ${supply.name}?`}
        description={
          supply.usedBy.length > 0
            ? 'Items on sale still use it, so it can only be archived after you change those items.'
            : 'Items can no longer use it. Its history is kept, and you can restore it at any time.'
        }
        confirmLabel="Archive"
        loading={setArchived.isPending}
        onConfirm={toggle}
      />
    </div>
  )
}
