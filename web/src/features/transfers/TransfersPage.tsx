import { ArrowLeftRight, Plus } from 'lucide-react'
import { useState } from 'react'
import type { StockTransfer } from '@/api/types'
import { Button, ButtonLink } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SegmentedControl } from '@/components/SegmentedControl'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { Toolbar } from '@/components/Toolbar'
import { formatTransferNumber } from '@/domain/transfers'
import { Can } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'
import { formatDateTime } from '@/lib/dates'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useTransferBranches, useTransfers } from './api'
import { contentsOf, routeOf, TransferStatusChip } from './shared'

type View = 'open' | 'received' | 'cancelled' | 'all'

const VIEWS: readonly { value: View; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'received', label: 'Received' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
]

/** When the transfer last moved forward. */
function lastStep(transfer: StockTransfer): string {
  return transfer.receivedAt ?? transfer.cancelledAt ?? transfer.dispatchedAt ?? transfer.createdAt
}

/** Stock moving between branches: what is on its way, and every transfer before. */
export default function TransfersPage() {
  const user = useSessionUser()
  const timezone = user.timezone ?? 'UTC'
  const online = useOnlineStatus()
  const choice = useBranchChoice()
  const branches = useTransferBranches()
  const [view, setView] = useState<View>('open')
  const transfers = useTransfers(
    {
      ...(view === 'all' ? {} : { status: view }),
      ...(choice.viewBranchId ? { branchId: choice.viewBranchId } : {}),
    },
    { enabled: !choice.loading },
  )
  const rows = transfers.data?.pages.flatMap((page) => page.rows) ?? []
  const href = (transfer: StockTransfer) => `/owner/transfers/${transfer.id}`
  const when = (transfer: StockTransfer) => formatDateTime(new Date(lastStep(transfer)), timezone)

  let list
  if (transfers.isPending && !online) {
    list = (
      <Panel>
        <EmptyState title="You're offline" description="Transfers show here when you reconnect." />
      </Panel>
    )
  } else if (transfers.isPending) {
    list = <SkeletonList rows={4} label="Loading transfers" />
  } else if (transfers.isError) {
    list = (
      <Panel>
        <ErrorState error={transfers.error} onRetry={() => void transfers.refetch()} />
      </Panel>
    )
  } else if (rows.length === 0) {
    list = (
      <Panel>
        <EmptyState
          title={view === 'open' ? 'Nothing on its way' : 'No transfers here'}
          description="A transfer moves stock from one branch to another. Stock leaves when it is sent and arrives when it is received."
          action={
            <Can action="stock">
              <ButtonLink to="/owner/transfers/new">New transfer</ButtonLink>
            </Can>
          }
        />
      </Panel>
    )
  } else {
    list = (
      <div className="flex flex-col gap-3">
        <DataTable
          caption="Transfers"
          rows={rows}
          rowKey={(transfer) => transfer.id}
          rowHref={href}
          columns={[
            {
              key: 'number',
              header: 'Transfer',
              className: 'whitespace-nowrap',
              cell: (transfer) => formatTransferNumber(transfer.number),
            },
            {
              key: 'route',
              header: 'From → to',
              cell: (transfer) => routeOf(branches.data, transfer),
            },
            {
              key: 'contents',
              header: 'Items',
              from: 'lg',
              className: 'whitespace-nowrap text-ink-muted',
              cell: contentsOf,
            },
            {
              key: 'status',
              header: 'Status',
              cell: (transfer) => <TransferStatusChip status={transfer.status} />,
            },
            {
              key: 'when',
              header: 'Last step',
              from: 'lg',
              className: 'whitespace-nowrap text-ink-muted',
              cell: when,
            },
          ]}
          mobileRow={(transfer) => (
            <ListItem
              wrap
              to={href(transfer)}
              leading={<ArrowLeftRight aria-hidden="true" className="icon" />}
              title={`${formatTransferNumber(transfer.number)} · ${routeOf(branches.data, transfer)}`}
              subtitle={`${contentsOf(transfer)} · ${when(transfer)}`}
              trailing={<TransferStatusChip status={transfer.status} />}
            />
          )}
        />
        {transfers.hasNextPage ? (
          <Button
            variant="secondary"
            className="self-center"
            onClick={() => void transfers.fetchNextPage()}
            loading={transfers.isFetchingNextPage}
            loadingLabel="Loading…"
          >
            Load more
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5 desk:gap-4">
      <PageHeader
        title="Transfers"
        subtitle="Stock moving between your branches."
        actions={
          <Can action="stock">
            <ButtonLink
              to="/owner/transfers/new"
              leadingIcon={<Plus aria-hidden="true" className="icon" />}
            >
              New transfer
            </ButtonLink>
          </Can>
        }
      />
      <Toolbar className="justify-between gap-y-3">
        <SegmentedControl label="Show" options={VIEWS} value={view} onChange={setView} />
        <BranchPicker mode="view" className="w-full sm:w-56" />
      </Toolbar>
      {list}
    </div>
  )
}
