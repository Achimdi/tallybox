import { CloudUpload, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ListGroup, ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { StatusChip } from '@/components/StatusChip'
import { useSessionUser } from '@/features/auth/session'
import { portalBase } from '@/features/orders/portal'
import { formatDateTime } from '@/lib/dates'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { requestSend } from './OfflineSync'
import { removePending, retryPending, useOfflineState, type PendingSale } from './offlineStore'

function itemWord(sale: PendingSale): string {
  const count = sale.input.lines.reduce((sum, line) => sum + line.quantity, 0)
  return `${count} ${count === 1 ? 'item' : 'items'}`
}

/**
 * Sales made offline on this phone and not yet recorded: each with its
 * receipt code, waiting to be sent or refused (with a way to try again).
 * Shows nothing when there are none.
 */
export function PendingSalesList() {
  const user = useSessionUser()
  const base = portalBase(user.role)
  const timezone = user.timezone ?? 'UTC'
  const currency = user.currencyCode ?? 'NGN'
  const online = useOnlineStatus()
  const { pending } = useOfflineState(user.id)
  const [removing, setRemoving] = useState<PendingSale | null>(null)

  if (pending.length === 0) return null
  const waiting = pending.filter((sale) => sale.status === 'waiting').length

  return (
    <section aria-labelledby="pending-sales-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pending-sales-title" className="text-title text-ink">
          Kept on this phone ({pending.length})
        </h2>
        {online && waiting > 0 ? (
          <Button
            variant="secondary"
            onClick={requestSend}
            leadingIcon={<CloudUpload aria-hidden="true" className="size-5" />}
          >
            Send now
          </Button>
        ) : null}
      </div>
      <p className="text-label font-normal text-ink-muted">
        {online
          ? 'Sales made offline are sent one by one. Each gets its order number when it arrives.'
          : "You're offline. These are sent when the phone is back online."}
      </p>
      <ListGroup>
        {pending.map((sale) => (
          <div key={sale.input.clientOrderId} className="flex flex-col">
            <ListItem
              wrap
              to={`${base}/orders/offline/${sale.input.clientOrderId}`}
              leading={<ReceiptText aria-hidden="true" className="size-5" />}
              title={`${sale.input.offlineRef} · ${formatDateTime(new Date(sale.input.soldAt), timezone)}`}
              subtitle={itemWord(sale)}
              trailing={
                <span className="flex flex-col items-end gap-1">
                  <Money
                    minor={sale.total}
                    currency={currency}
                    className="font-semibold text-ink"
                  />
                  <StatusChip
                    status={sale.status === 'failed' ? 'send_failed' : 'waiting_to_send'}
                  />
                </span>
              }
            />
            {sale.status === 'failed' ? (
              <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
                <p className="text-label font-normal text-ink-muted">{sale.problem}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      retryPending(user.id, sale.input.clientOrderId)
                      requestSend()
                    }}
                  >
                    Try again
                  </Button>
                  <Button variant="ghost" onClick={() => setRemoving(sale)}>
                    Remove from this phone
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
      </ListGroup>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={`Remove ${removing?.input.offlineRef ?? 'this sale'}?`}
        description="It will never be recorded: its money won't count in any total, and its stock won't go down. Only do this once the owner has dealt with it."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={() => {
          if (removing) removePending(user.id, removing.input.clientOrderId)
          setRemoving(null)
        }}
      />
    </section>
  )
}

/**
 * One line under the top bar while this phone has unsent sales: how many, and
 * a link to them. Hidden when there are none.
 */
export function PendingSalesNotice() {
  const user = useSessionUser()
  const online = useOnlineStatus()
  const { pending } = useOfflineState(user.id)
  if (pending.length === 0) return null
  const failed = pending.filter((sale) => sale.status === 'failed').length
  const base = portalBase(user.role)
  const count = `${pending.length} ${pending.length === 1 ? 'sale' : 'sales'}`
  const text =
    failed > 0
      ? `${failed} ${failed === 1 ? 'sale' : 'sales'} made offline couldn't be sent.`
      : online
        ? `Sending ${count} made offline…`
        : `${count} kept on this phone, to send when you're back online.`
  return (
    <div
      role="status"
      className={`no-print border-b border-line px-4 py-2 text-center text-label ${
        failed > 0 ? 'bg-error-soft text-error-strong' : 'bg-info-soft text-info'
      }`}
    >
      {text}{' '}
      <Link to={`${base}/orders`} className="font-semibold underline">
        See them
      </Link>
    </div>
  )
}
