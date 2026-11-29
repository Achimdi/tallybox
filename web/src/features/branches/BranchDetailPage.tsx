import {
  Banknote,
  DoorClosed,
  DoorOpen,
  LayoutDashboard,
  Package,
  Pencil,
  ReceiptText,
  Star,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import type { Branch } from '@/api/types'
import { ErrorBanner } from '@/components/Banner'
import { BackLink } from '@/components/BackLink'
import { Button, ButtonLink } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Money } from '@/components/Money'
import { Skeleton } from '@/components/Skeleton'
import { StatCard } from '@/components/StatCard'
import { ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { useToast } from '@/components/toast-context'
import { useSessionUser } from '@/features/auth/session'
import { useDashboard } from '@/features/business/api'
import { useItems } from '@/features/items/api'
import { AppError, toAppError } from '@/lib/errors'
import { stockStatus } from '@/lib/stock'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useBranches, useSetBranchActive, useSetDefaultBranch } from './api'
import { storeBranchChoice } from './selection'

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-label font-normal text-ink-muted">{label}</dt>
      <dd className="text-body break-words text-ink">{children}</dd>
    </div>
  )
}

/** Today's figures and stock at a glance for one branch. */
function BranchOverview({ branch }: { branch: Branch }) {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const day = useDashboard(branch.id)
  const items = useItems(branch.id)

  const counted = (items.data ?? []).filter((item) => item.active && item.tracksOwnStock)
  const low = counted.filter(
    (item) => stockStatus(item.quantity, item.lowStockLevel) !== 'in_stock',
  )

  return (
    <section aria-label="Today" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {day.isPending ? (
        <>
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </>
      ) : day.isError ? (
        <div className="rounded-card border border-line bg-surface-raised sm:col-span-2">
          <ErrorState error={day.error} onRetry={() => void day.refetch()} />
        </div>
      ) : (
        <>
          <StatCard
            label="Sales today"
            icon={Banknote}
            value={<Money minor={day.data.today.sales} currency={currency} />}
          />
          <StatCard label="Orders today" icon={ReceiptText} value={day.data.today.orders} />
        </>
      )}
      {items.isPending ? (
        <Skeleton className="h-28 rounded-card" />
      ) : items.isError ? null : (
        <StatCard
          label="Low or out of stock"
          icon={Package}
          value={low.length}
          trend={{ direction: 'flat', label: `of ${counted.length} counted items` }}
        />
      )}
    </section>
  )
}

/** One branch: its details, today's figures, and the owner's actions. */
export default function BranchDetailPage() {
  const { branchId = '' } = useParams()
  const user = useSessionUser()
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const branches = useBranches()
  const setActive = useSetBranchActive()
  const setDefault = useSetDefaultBranch()
  const [confirm, setConfirm] = useState<'close' | 'main' | null>(null)
  const [error, setError] = useState<AppError | null>(null)

  if (branches.isPending) {
    return (
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading branch</span>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-40 w-full rounded-card" />
      </div>
    )
  }
  const branch = branches.data?.find((candidate) => candidate.id === branchId)
  if (branches.isError || !branch) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink to="/owner/branches" label="Branches" />
        <ErrorState
          headingLevel={1}
          error={branches.error ?? new AppError('not_found')}
          {...(branches.isError ? { onRetry: () => void branches.refetch() } : {})}
        />
      </div>
    )
  }

  /** Opens a screen with this branch chosen. */
  const openWith = (path: string) => {
    storeBranchChoice(user.id, branch.id)
    void navigate(path)
  }

  const toggleActive = async () => {
    setError(null)
    try {
      await setActive.mutateAsync({ branchId: branch.id, active: !branch.active })
      toast({
        title: branch.active ? `${branch.name} closed` : `${branch.name} is open again`,
        tone: 'success',
      })
    } catch (thrown) {
      setError(toAppError(thrown))
    } finally {
      setConfirm(null)
    }
  }

  const makeMain = async () => {
    setError(null)
    try {
      await setDefault.mutateAsync(branch.id)
      toast({ title: `${branch.name} is now the main branch`, tone: 'success' })
    } catch (thrown) {
      setError(toAppError(thrown))
    } finally {
      setConfirm(null)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <BackLink to="/owner/branches" label="Branches" />
      <header className="flex flex-col gap-2">
        <h1 className="text-title-lg break-words text-ink">{branch.name}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {branch.isDefault ? <StatusChip status="main_branch" label="Main branch" /> : null}
          {branch.active ? (
            <StatusChip status="active" label="Open" />
          ) : (
            <StatusChip status="closed" />
          )}
        </div>
      </header>
      <ErrorBanner error={error} />

      <section
        aria-label="Details"
        className="rounded-card border border-line bg-surface-raised p-5 shadow-soft"
      >
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Detail label="Short code">{branch.code}</Detail>
          <Detail label="Address">{branch.address ?? 'Not set'}</Detail>
          <Detail label="Phone">{branch.phone ?? 'Not set'}</Detail>
        </dl>
      </section>

      <BranchOverview branch={branch} />

      <nav aria-label="This branch" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Button
          variant="secondary"
          onClick={() => openWith('/owner/dashboard')}
          leadingIcon={<LayoutDashboard aria-hidden="true" className="size-5" />}
        >
          Dashboard
        </Button>
        <Button
          variant="secondary"
          onClick={() => openWith('/owner/items')}
          leadingIcon={<Package aria-hidden="true" className="size-5" />}
        >
          Stock
        </Button>
        <Button
          variant="secondary"
          onClick={() => openWith('/owner/orders')}
          leadingIcon={<ReceiptText aria-hidden="true" className="size-5" />}
        >
          Orders
        </Button>
      </nav>

      <section className="flex flex-col gap-3">
        <h2 className="text-title text-ink">Manage</h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <ButtonLink
            to={`/owner/branches/${branch.id}/edit`}
            variant="secondary"
            leadingIcon={<Pencil aria-hidden="true" className="size-5" />}
          >
            Edit details
          </ButtonLink>
          {!branch.isDefault && branch.active ? (
            <Button
              variant="secondary"
              onClick={() => setConfirm('main')}
              disabled={!online}
              leadingIcon={<Star aria-hidden="true" className="size-5" />}
            >
              Make main branch
            </Button>
          ) : null}
          {branch.isDefault ? null : (
            <Button
              variant="secondary"
              onClick={() => (branch.active ? setConfirm('close') : void toggleActive())}
              loading={setActive.isPending && !branch.active}
              loadingLabel="Opening…"
              disabled={!online}
              leadingIcon={
                branch.active ? (
                  <DoorClosed aria-hidden="true" className="size-5" />
                ) : (
                  <DoorOpen aria-hidden="true" className="size-5" />
                )
              }
            >
              {branch.active ? 'Close branch' : 'Open again'}
            </Button>
          )}
        </div>
        {branch.isDefault ? (
          <p className="text-label font-normal text-ink-muted">
            The main branch is where anything without a branch belongs, and it is always open. To
            close it, make another branch the main branch first.
          </p>
        ) : null}
      </section>

      <ConfirmDialog
        open={confirm === 'close'}
        onOpenChange={(open) => setConfirm(open ? 'close' : null)}
        title={`Close ${branch.name}?`}
        description="Nothing more can be sold, restocked or counted there. Its sales, stock and history are kept, and you can open it again later."
        confirmLabel="Close branch"
        tone="danger"
        loading={setActive.isPending}
        onConfirm={() => void toggleActive()}
      />
      <ConfirmDialog
        open={confirm === 'main'}
        onOpenChange={(open) => setConfirm(open ? 'main' : null)}
        title={`Make ${branch.name} the main branch?`}
        description="The main branch is where anything saved without a branch goes, and it can't be closed. Nothing already recorded moves."
        confirmLabel="Make main branch"
        loading={setDefault.isPending}
        onConfirm={() => void makeMain()}
      />
    </div>
  )
}
