import { CircleCheckBig, CirclePause, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import type { Item, Supply } from '@/api/types'
import { Banner, ErrorBanner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { CheckboxField } from '@/components/CheckboxField'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FilterChips } from '@/components/FilterChips'
import { IconButton } from '@/components/IconButton'
import { Money } from '@/components/Money'
import { QuantityStepper } from '@/components/QuantityStepper'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import {
  cartCount,
  describeStockProblems,
  ORDER_LIMITS,
  PAYMENT_METHODS,
  paymentMethodLabel,
  type PaymentMethod,
  type StockProblem,
} from '@/domain/orders'
import { describeSupplyShortfall } from '@/domain/supplies'
import { useSessionUser } from '@/features/auth/session'
import { addPendingSale, nextOfflineRef } from '@/features/offline/offlineStore'
import { offlineInputFromCart } from '@/features/offline/offlineSale'
import { cn } from '@/lib/cn'
import { AppError, toAppError } from '@/lib/errors'
import { formatMoney } from '@/lib/money'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useCreateOrder, useSaveHeldOrder } from './api'
import { useCart } from './cartStore'
import { capOrMax, sellingStock } from './stockRoom'
import { portalBase } from './portal'

const REFERENCE_LABEL: Record<PaymentMethod, string | null> = {
  cash: null,
  bank_transfer: 'Transfer reference',
  card: 'Card machine receipt number',
}

interface CartPanelProps {
  items: readonly Item[]
  /** Shared supplies, to check items that use them. */
  supplies: readonly Supply[]
  /** Where it is sold (null: the main branch). Kept with a sale made offline. */
  branchId: string | null
  /** Called after confirming or holding, for example to close the cart sheet. */
  onDone?: () => void
  /**
   * The desktop side panel: the total, payment and the buttons stay pinned at
   * the foot of the panel while the lines scroll above them.
   */
  pinned?: boolean
}

/** The cart, the payment details, and the Hold and Confirm buttons. */
export function CartPanel({ items, supplies, branchId, onDone, pinned = false }: CartPanelProps) {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const { cart, setQuantity, setFields, clear } = useCart(user.id)
  const createOrder = useCreateOrder()
  const saveHeld = useSaveHeldOrder()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<AppError | null>(null)

  const itemsById = new Map(items.map((item) => [item.id, item]))
  const stock = sellingStock(items, supplies, cart.lines)
  const lines = cart.lines.map((line) => {
    const item = itemsById.get(line.itemId)
    const ownLeft = stock.ownShortfall(line.itemId, line.quantity)
    return {
      ...line,
      item,
      ownLeft,
      lineTotal: item ? item.price * line.quantity : 0,
      // Checked again on the server when confirming; this is a quick warning.
      problem: !item || !item.active ? 'unavailable' : ownLeft !== null ? 'short' : null,
    }
  })
  const total = lines.reduce((sum, line) => sum + line.lineTotal, 0)
  // Shared supplies never block: only missing items and short own stock do.
  const hasProblems = lines.some((line) => line.problem !== null)
  const empty = cart.lines.length === 0
  const busy = createOrder.isPending || saveHeld.isPending

  // Offline, confirming keeps the sale on this phone; it is sent once online.
  const canConfirm =
    !empty && !hasProblems && cart.paymentMethod !== null && cart.paymentConfirmed && !busy

  /** Keeps the sale on this phone, to be sent once online, and shows its receipt. */
  const saveOffline = async () => {
    if (!cart.paymentMethod) return
    const input = offlineInputFromCart({
      clientOrderId: cart.clientOrderId,
      offlineRef: nextOfflineRef(),
      soldAt: new Date(),
      lines: cart.lines,
      itemsById,
      paymentMethod: cart.paymentMethod,
      paymentReference: cart.paymentReference,
      customerName: cart.customerName,
      customerPhone: cart.customerPhone,
      note: cart.note,
      branchId,
    })
    const kept =
      input !== null &&
      addPendingSale(user.id, {
        input,
        staffName: user.displayName,
        total,
        status: 'waiting',
        problem: null,
        heldOrderId: cart.heldOrderId,
      })
    setConfirming(false)
    if (!kept) {
      setError(new AppError('offline_save_failed'))
      return
    }
    clear()
    onDone?.()
    await navigate(`${portalBase(user)}/orders/offline/${input.clientOrderId}`)
  }

  const confirm = async () => {
    if (!cart.paymentMethod) return
    setError(null)
    if (!online) {
      await saveOffline()
      return
    }
    try {
      const order = await createOrder.mutateAsync({
        clientOrderId: cart.clientOrderId,
        lines: cart.lines,
        paymentMethod: cart.paymentMethod,
        paymentReference: cart.paymentReference,
        paymentConfirmed: cart.paymentConfirmed,
        customerName: cart.customerName,
        customerPhone: cart.customerPhone,
        note: cart.note,
        heldOrderId: cart.heldOrderId,
        branchId,
      })
      setConfirming(false)
      clear()
      onDone?.()
      await navigate(`${portalBase(user)}/orders/${order.id}/done`)
    } catch (thrown) {
      const appError = toAppError(thrown)
      // The connection dropped on the way: keep it on the phone instead. If the
      // order did reach the server, sending it later returns that same order.
      if (appError.code === 'offline') {
        await saveOffline()
        return
      }
      setConfirming(false)
      setError(appError)
    }
  }

  const hold = async () => {
    setError(null)
    try {
      await saveHeld.mutateAsync({
        heldOrderId: cart.heldOrderId,
        lines: cart.lines,
        customerName: cart.customerName,
        customerPhone: cart.customerPhone,
        note: cart.note,
        branchId,
      })
      clear()
      onDone?.()
      toast({
        title: 'Order held',
        description: 'Tap Held orders at the top of New order to carry on with it.',
        tone: 'success',
      })
    } catch (thrown) {
      setError(toAppError(thrown))
    }
  }

  if (empty) {
    return (
      <div className={cn('flex flex-col items-center gap-2 py-8 text-center', pinned && 'px-4')}>
        <p className="text-body font-semibold text-ink">The cart is empty</p>
        <p className="text-label font-normal text-ink-muted">Tap an item to add it.</p>
      </div>
    )
  }

  const problems = error?.details?.problems as StockProblem[] | undefined
  const unavailableNames = error?.details?.names as string[] | undefined
  const referenceLabel = cart.paymentMethod ? REFERENCE_LABEL[cart.paymentMethod] : null

  const errorBanner =
    error?.code === 'insufficient_stock' && problems?.length ? (
      <Banner
        tone="error"
        title={describeStockProblems(problems)}
        description="Stock changed while you were selling. Lower the quantity or remove an item, then confirm again."
      />
    ) : error?.code === 'item_unavailable' && unavailableNames ? (
      <Banner
        tone="error"
        title={`No longer sold: ${unavailableNames.join(', ')}`}
        description="Remove it from the cart, then confirm again."
      />
    ) : (
      <ErrorBanner error={error} />
    )

  const totalRow = (
    <div
      className={cn(
        'flex flex-wrap items-baseline justify-between gap-x-3',
        !pinned && 'border-t-2 border-line pt-3',
      )}
    >
      <span className="text-body font-semibold text-ink">
        Total · {cartCount(cart.lines)} {cartCount(cart.lines) === 1 ? 'item' : 'items'}
      </span>
      <Money minor={total} currency={currency} className="text-title-lg text-ink" />
    </div>
  )

  return (
    <div className={cn('flex flex-col', !pinned && 'gap-5')}>
      <div className={cn('flex flex-col gap-5', pinned && 'gap-4 px-4 pt-2 pb-4')}>
        {cart.heldOrderId ? (
          <Banner
            tone="info"
            title="Resumed from a held order"
            description="Confirming it removes the hold."
          />
        ) : null}

        {!error && stock.supplyShortfalls.length > 0 ? (
          <Banner
            tone="warning"
            title={stock.supplyShortfalls.map(describeSupplyShortfall).join(' ')}
            description="You can still confirm. The count stops at 0; record a restock when more arrive."
          />
        ) : null}

        <section aria-label="Cart" className="flex flex-col gap-3">
          <ul className="flex flex-col divide-y divide-line">
            {lines.map((line) => {
              const name = line.item?.name ?? 'item'
              return (
                <li
                  key={line.itemId}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 desk:gap-1.5 desk:py-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 text-body font-medium break-words text-ink">
                      {line.item?.name ?? 'Removed item'}
                    </span>
                    <Money
                      minor={line.lineTotal}
                      currency={currency}
                      className="shrink-0 text-body font-semibold text-ink"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    <div className="flex min-w-0 flex-col">
                      {line.item ? (
                        <span className="text-label font-normal text-ink-muted">
                          <Money minor={line.item.price} currency={currency} /> each
                        </span>
                      ) : null}
                      {line.problem === 'short' ? (
                        <span className="text-label font-semibold text-error-strong">
                          Only {line.ownLeft ?? 0} left
                        </span>
                      ) : line.problem === 'unavailable' ? (
                        <span className="text-label font-semibold text-error-strong">
                          No longer sold
                        </span>
                      ) : null}
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                      <QuantityStepper
                        label={`Quantity of ${name}`}
                        value={line.quantity}
                        min={1}
                        max={Math.max(capOrMax(stock.capFor(line.itemId)), line.quantity)}
                        onChange={(quantity) => setQuantity(line.itemId, quantity)}
                      />
                      <IconButton
                        label={`Remove ${name}`}
                        icon={Trash2}
                        onClick={() => setQuantity(line.itemId, 0)}
                      />
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
          {pinned ? null : totalRow}
        </section>

        <details className="group rounded-control border border-line bg-surface-raised">
          <summary className="flex min-h-(--tb-control) cursor-pointer items-center px-4 text-label text-ink desk:px-3">
            Customer details (optional)
            {cart.customerName ? (
              <span className="ml-2 font-normal text-ink-muted">· {cart.customerName}</span>
            ) : null}
          </summary>
          <div className="flex flex-col gap-3 px-4 pb-4 desk:px-3 desk:pb-3">
            <TextField
              label="Customer name"
              autoComplete="off"
              maxLength={ORDER_LIMITS.customerNameMax}
              value={cart.customerName}
              onChange={(event) => setFields({ customerName: event.target.value })}
            />
            <TextField
              label="Customer phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              maxLength={ORDER_LIMITS.customerPhoneMax}
              hint="Used to send the receipt on WhatsApp."
              value={cart.customerPhone}
              onChange={(event) => setFields({ customerPhone: event.target.value })}
            />
            <TextField
              label="Note"
              autoComplete="off"
              maxLength={ORDER_LIMITS.noteMax}
              value={cart.note}
              onChange={(event) => setFields({ note: event.target.value })}
            />
          </div>
        </details>
      </div>

      <div
        className={cn(
          'flex flex-col gap-5',
          // Pinned only where the screen is tall enough to leave room for the lines.
          pinned &&
            'bottom-0 gap-3 border-t border-line bg-surface-raised p-4 desk:gap-2.5 [@media(min-height:36rem)]:sticky',
        )}
      >
        {errorBanner}
        {pinned ? totalRow : null}

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-label text-ink">How did the customer pay?</legend>
          <FilterChips
            label="Payment method"
            options={PAYMENT_METHODS}
            value={cart.paymentMethod ?? ('' as PaymentMethod)}
            onChange={(paymentMethod) => setFields({ paymentMethod })}
          />
        </fieldset>

        {referenceLabel ? (
          <TextField
            label={referenceLabel}
            autoComplete="off"
            maxLength={ORDER_LIMITS.paymentReferenceMax}
            optional
            hint="Helps match the payment later."
            value={cart.paymentReference}
            onChange={(event) => setFields({ paymentReference: event.target.value })}
          />
        ) : null}

        <CheckboxField
          label="Payment received"
          description="Tick only after checking the money has really arrived."
          checked={cart.paymentConfirmed}
          onChange={(paymentConfirmed) => setFields({ paymentConfirmed })}
          disabled={hasProblems}
          emphasis
        />

        <div
          className={cn(
            'flex flex-col-reverse gap-3',
            // Side by side in the desktop panel, Confirm on the right.
            pinned && 'grid grid-cols-[auto_minmax(0,1fr)] gap-2',
          )}
        >
          <Button
            variant="secondary"
            onClick={() => void hold()}
            loading={saveHeld.isPending}
            loadingLabel="Holding…"
            disabled={!online || busy}
            leadingIcon={<CirclePause aria-hidden="true" className="icon" />}
            // As tall as Confirm when the two sit side by side.
            className={cn(pinned && 'min-h-(--tb-control-lg)')}
          >
            Hold order
          </Button>
          <Button
            size="lg"
            onClick={() => setConfirming(true)}
            disabled={!canConfirm}
            leadingIcon={<CircleCheckBig aria-hidden="true" className="icon" />}
            fullWidth
          >
            Confirm order
          </Button>
        </div>
        {!cart.paymentConfirmed && cart.paymentMethod ? (
          <p className="text-center text-label font-normal text-ink-muted">
            Confirm unlocks once &quot;Payment received&quot; is ticked.
          </p>
        ) : !cart.paymentMethod ? (
          <p className="text-center text-label font-normal text-ink-muted">
            Choose how the customer paid.
          </p>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Confirm this order?"
        description={`${formatMoney(total, currency)} paid by ${cart.paymentMethod ? paymentMethodLabel(cart.paymentMethod).toLowerCase() : ''}. ${online ? 'Stock goes down straight away.' : "You're offline: the sale is kept on this phone and sent when you're back online."}`}
        confirmLabel="Confirm order"
        loading={createOrder.isPending}
        onConfirm={() => void confirm()}
      />
    </div>
  )
}
