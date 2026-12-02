import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import type { StockMovement } from '@/api/types'
import { Button } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { Money } from '@/components/Money'
import { Panel } from '@/components/Panel'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { formatOrderNumber } from '@/domain/orders'
import { adjustReasonLabel, formatDelta, movementTypeLabel } from '@/domain/stock'
import { formatTransferNumber } from '@/domain/transfers'
import { useSessionUser } from '@/features/auth/session'
import { cn } from '@/lib/cn'
import { formatDateTime } from '@/lib/dates'
import type { useMovements } from './api'

function describe(move: StockMovement): string {
  const parts = [`${move.quantityBefore} → ${move.quantityAfter}`]
  // A shared supply used (or returned) by a sale says which item it was for.
  if (move.sourceItemName) parts.push(`for ${move.sourceItemName}`)
  if (move.orderNumber !== null) parts.push(`order ${formatOrderNumber(move.orderNumber)}`)
  if (move.transferNumber !== null) {
    parts.push(`transfer ${formatTransferNumber(move.transferNumber)}`)
  }
  if (move.supplier) parts.push(move.supplier)
  parts.push(`by ${move.createdByName}`)
  return parts.join(' · ')
}

/** Where the change came from: the order, delivery, item it was for, and any note. */
function source(move: StockMovement): string {
  const parts: string[] = []
  if (move.sourceItemName) parts.push(`for ${move.sourceItemName}`)
  // A non-breaking space keeps "order #0051" on one line.
  if (move.orderNumber !== null) parts.push(`order\u00a0${formatOrderNumber(move.orderNumber)}`)
  if (move.transferNumber !== null) {
    parts.push(`transfer\u00a0${formatTransferNumber(move.transferNumber)}`)
  }
  if (move.supplier) parts.push(move.supplier)
  if (move.note) parts.push(`“${move.note}”`)
  return parts.join(' · ')
}

function changeLabel(move: StockMovement): string {
  return `${movementTypeLabel(move.type)}${move.reason ? ` · ${adjustReasonLabel(move.reason)}` : ''}`
}

/** The signed change with an arrow: direction never relies on colour alone. */
function Delta({ move }: { move: StockMovement }) {
  const up = move.delta > 0
  const Arrow = up ? ArrowUpRight : ArrowDownRight
  return (
    <span
      className={cn(
        'inline-flex items-center justify-end gap-1 font-semibold tabular-nums',
        up ? 'text-success' : 'text-error-strong',
      )}
    >
      <Arrow aria-hidden="true" className="icon-sm" />
      {formatDelta(move.delta)}
    </span>
  )
}

interface MovementListProps {
  movements: ReturnType<typeof useMovements>
  /** Show the item name on each row (the ledger), or not (one item's history). */
  showItem: boolean
  emptyTitle: string
  /** The branch's name for each row, when rows can come from several branches. */
  branchName?: (branchId: string) => string | null
  /** A table with columns from tablet size up (the ledger); rows otherwise. */
  table?: boolean
}

/** Stock changes, newest first, with "Load more". Direction is shown by sign and arrow, not colour alone. */
export function MovementList({
  movements,
  showItem,
  emptyTitle,
  branchName,
  table = false,
}: MovementListProps) {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const timezone = user.timezone ?? 'UTC'

  if (movements.isPending) return <SkeletonList rows={5} label="Loading stock changes" />
  if (movements.isError) {
    return (
      <Panel>
        <ErrorState error={movements.error} onRetry={() => void movements.refetch()} />
      </Panel>
    )
  }
  const rows = movements.data.pages.flatMap((page) => page.rows)
  const total = movements.data.pages[0]?.total ?? 0
  if (rows.length === 0) {
    return (
      <Panel>
        <EmptyState title={emptyTitle} />
      </Panel>
    )
  }

  const row = (move: StockMovement) => {
    const up = move.delta > 0
    const Arrow = up ? ArrowUpRight : ArrowDownRight
    return (
      <div className="flex items-start gap-3 px-4 py-3 desk:py-2.5">
        <Arrow
          aria-hidden="true"
          className={cn('mt-0.5 icon shrink-0', up ? 'text-success' : 'text-error-strong')}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-body font-medium break-words text-ink">
            {showItem ? `${move.itemName} · ` : ''}
            {changeLabel(move)}
          </span>
          <span className="text-label font-normal break-words text-ink-muted">
            {describe(move)}
          </span>
          {move.note ? (
            <span className="text-label font-normal break-words text-ink-muted">“{move.note}”</span>
          ) : null}
          <span className="text-caption text-ink-subtle">
            {branchName?.(move.branchId) ? `${branchName(move.branchId)} · ` : ''}
            {formatDateTime(new Date(move.createdAt), timezone)}
            {move.unitCost !== null ? (
              <>
                {' · cost '}
                <Money minor={move.unitCost} currency={currency} /> each
              </>
            ) : null}
          </span>
        </div>
        <span
          className={cn(
            'shrink-0 text-body font-bold tabular-nums',
            up ? 'text-success' : 'text-error-strong',
          )}
        >
          {formatDelta(move.delta)}
        </span>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {table ? (
        <DataTable
          caption="Stock changes"
          rows={rows}
          rowKey={(move) => move.id}
          columns={[
            {
              key: 'when',
              header: 'When',
              className: 'whitespace-nowrap text-ink-muted',
              cell: (move) => formatDateTime(new Date(move.createdAt), timezone),
            },
            ...(showItem
              ? [
                  {
                    key: 'item',
                    header: 'Item or supply',
                    className: 'font-medium',
                    cell: (move: StockMovement) => move.itemName,
                  },
                ]
              : []),
            { key: 'change', header: 'Change', cell: changeLabel },
            {
              key: 'delta',
              header: 'Quantity',
              align: 'right' as const,
              cell: (move: StockMovement) => <Delta move={move} />,
            },
            {
              key: 'stock',
              header: 'Stock',
              align: 'right' as const,
              from: 'lg' as const,
              className: 'whitespace-nowrap text-ink-muted',
              cell: (move: StockMovement) => `${move.quantityBefore} → ${move.quantityAfter}`,
            },
            {
              key: 'source',
              header: 'Details',
              from: 'lg' as const,
              className: 'text-label text-ink-muted',
              cell: (move: StockMovement) => (
                <>
                  {source(move) || '—'}
                  {move.unitCost !== null ? (
                    <>
                      {source(move) ? ' · ' : ''}
                      cost <Money minor={move.unitCost} currency={currency} /> each
                    </>
                  ) : null}
                </>
              ),
            },
            {
              key: 'by',
              header: 'By',
              from: 'lg' as const,
              className: 'whitespace-nowrap text-ink-muted',
              cell: (move: StockMovement) => move.createdByName,
            },
            ...(branchName
              ? [
                  {
                    key: 'branch',
                    header: 'Branch',
                    from: 'xl' as const,
                    className: 'whitespace-nowrap text-ink-muted',
                    cell: (move: StockMovement) => branchName(move.branchId) ?? '—',
                  },
                ]
              : []),
          ]}
          mobileRow={row}
        />
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-raised">
          {rows.map((move) => (
            <li key={move.id}>{row(move)}</li>
          ))}
        </ul>
      )}
      {movements.hasNextPage ? (
        <Button
          variant="secondary"
          className="self-center"
          onClick={() => void movements.fetchNextPage()}
          loading={movements.isFetchingNextPage}
          loadingLabel="Loading…"
        >
          Load more ({rows.length} of {total})
        </Button>
      ) : null}
    </div>
  )
}
