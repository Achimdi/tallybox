import { cn } from '@/lib/cn'
import { availabilityLabel } from '@/lib/stock'
import { Money } from './Money'
import { StatusChip } from './StatusChip'

interface ItemCardProps {
  name: string
  /** Selling price in minor units. */
  price: number
  currency: string
  /**
   * How many can be sold (with what is already in the cart): the item's own
   * stock. Null: it doesn't count its own stock, so nothing limits it.
   */
  available: number | null
  /** How many sales its shared supplies cover, for a warning only. Null: uses none. */
  suppliesCover?: number | null
  lowStockLevel: number
  unit?: string
  /** How many of this item are already in the cart. */
  inCart?: number
  /** Tap to add one. Leave out for a read-only card. */
  onAdd?: () => void
  className?: string
}

/**
 * An item in the selling grid: name, price and stock. Items out of their own
 * stock cannot be tapped; low or empty shared supplies only show a warning.
 */
export function ItemCard({
  name,
  price,
  currency,
  available,
  suppliesCover = null,
  lowStockLevel,
  unit,
  inCart = 0,
  onAdd,
  className,
}: ItemCardProps) {
  const { status, label } = availabilityLabel({ available, suppliesCover, lowStockLevel, unit })
  const outOfStock = available !== null && available <= 0
  const atLimit = available !== null && inCart >= available
  const readOnly = onAdd === undefined

  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="line-clamp-2 text-body font-semibold text-ink desk:line-clamp-3">
          {readOnly ? null : <span className="sr-only">Add</span>} {name}
        </span>
        {inCart > 0 ? (
          <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-caption font-bold text-grey-900 tabular-nums">
            {inCart}
            <span className="sr-only"> in cart</span>
          </span>
        ) : null}
      </span>
      <Money
        minor={price}
        currency={currency}
        className="text-body-lg font-bold text-ink desk:font-semibold"
      />
      <span className="mt-auto flex min-h-6 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        {status === null || status === 'in_stock' ? (
          <span className="text-label font-normal text-ink-muted tabular-nums">{label}</span>
        ) : (
          <StatusChip status={status} label={label} />
        )}
      </span>
    </>
  )

  const classes = cn(
    'flex min-h-32 w-full flex-col gap-1.5 rounded-card border border-line bg-surface-raised p-4 text-left shadow-soft',
    // Smaller on desktops with a mouse, so more items fit on the screen.
    'desk:min-h-24 desk:gap-1 desk:p-3',
    className,
  )

  if (readOnly) return <div className={classes}>{body}</div>

  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={outOfStock || atLimit}
      // The visible text is the button's name ("Add Water ₦300 24 in stock"),
      // so people using voice control can say what they see (WCAG 2.5.3).
      className={cn(
        classes,
        'transition-[border-color,box-shadow,transform] duration-150',
        'enabled:hover:border-primary enabled:active:scale-[0.98]',
        outOfStock && 'cursor-not-allowed opacity-60',
        atLimit && !outOfStock && 'cursor-not-allowed',
      )}
    >
      {body}
    </button>
  )
}
