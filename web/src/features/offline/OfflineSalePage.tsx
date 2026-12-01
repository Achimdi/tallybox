import { CloudUpload, TriangleAlert } from 'lucide-react'
import { Navigate, useParams } from 'react-router'
import { Banner } from '@/components/Banner'
import { Button, ButtonLink } from '@/components/Button'
import { Money } from '@/components/Money'
import { EmptyState } from '@/components/states'
import { SuccessCheck } from '@/components/SuccessCheck'
import { paymentMethodLabel } from '@/domain/orders'
import { useSessionUser } from '@/features/auth/session'
import { portalBase } from '@/features/orders/portal'
import { ReceiptActionsFor } from '@/features/receipts/ReceiptActions'
import { buildReceipt } from '@/features/receipts/receipt'
import { dateKey } from '@/lib/dates'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { requestSend } from './OfflineSync'
import { orderFromPending } from './offlineSale'
import { useOfflineState } from './offlineStore'

/**
 * Shown straight after confirming a sale offline: it is kept on this phone and
 * its receipt can be shared or printed now. Once it has been sent, this page
 * opens the real order instead.
 */
export default function OfflineSalePage() {
  const { clientOrderId = '' } = useParams()
  const user = useSessionUser()
  const base = portalBase(user)
  const online = useOnlineStatus()
  const offline = useOfflineState(user.id)

  const sent = offline.sent.find((sale) => sale.clientOrderId === clientOrderId)
  if (sent) return <Navigate to={`${base}/orders/${sent.orderId}/done`} replace />

  const sale = offline.pending.find((one) => one.input.clientOrderId === clientOrderId)
  if (!sale) {
    return (
      <EmptyState
        headingLevel={1}
        title="This sale isn't on this phone"
        description="It may have been sent already, or made on another phone."
        action={<ButtonLink to={`${base}/orders`}>Orders</ButtonLink>}
      />
    )
  }

  const settings = offline.snapshot?.settings
  const timezone = settings?.timezone ?? user.timezone ?? 'UTC'
  const order = orderFromPending(sale, undefined, dateKey(new Date(sale.input.soldAt), timezone))
  const itemCount = order.lines.reduce((sum, line) => sum + line.quantity, 0)
  const currency = settings?.currencyCode ?? user.currencyCode ?? 'NGN'

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-6 py-6 text-center">
      <SuccessCheck />
      <div className="flex flex-col gap-1">
        <h1 className="text-title-lg text-ink">Sale {sale.input.offlineRef} kept on this phone</h1>
        <p className="text-body text-ink-muted">
          {itemCount} {itemCount === 1 ? 'item' : 'items'} ·{' '}
          {paymentMethodLabel(order.paymentMethod)}
          {order.customerName ? ` · ${order.customerName}` : ''}
        </p>
      </div>
      <Money minor={order.total} currency={currency} className="text-display text-ink" />

      {sale.status === 'failed' ? (
        <Banner tone="error" title="This sale couldn't be sent" description={sale.problem ?? ''} />
      ) : (
        <div className="flex w-full flex-col items-center gap-3">
          <Banner
            tone="info"
            title={online ? 'Sending it now' : 'It will be sent when you are back online'}
            description="It gets its order number then. The receipt shows its offline code, which stays on the order."
          />
          {online ? (
            <Button
              variant="secondary"
              onClick={requestSend}
              leadingIcon={<CloudUpload aria-hidden="true" className="icon" />}
            >
              Send now
            </Button>
          ) : null}
        </div>
      )}

      {settings ? (
        <ReceiptActionsFor
          receipt={buildReceipt(
            order,
            { ...settings, logoUrl: offline.snapshot?.logoDataUrl ?? null },
            offline.snapshot?.branches ?? [],
          )}
          currencyCode={currency}
          layout="wide"
        />
      ) : (
        <p className="flex items-center gap-2 text-body text-ink-muted">
          <TriangleAlert aria-hidden="true" className="icon text-warning" />
          The receipt can be made once the phone is back online.
        </p>
      )}

      <div className="flex w-full flex-col gap-3 border-t border-line pt-6">
        <ButtonLink to={`${base}/new-order`} size="lg" variant="secondary" fullWidth>
          New order
        </ButtonLink>
      </div>
    </div>
  )
}
