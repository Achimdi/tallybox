import type { Order } from '@/api/types'
import { Money } from '@/components/Money'
import { cn } from '@/lib/cn'

/** An order's total; a voided one is struck through, as it no longer counts. */
export function OrderTotal({ order, currency }: { order: Order; currency: string }) {
  return (
    <Money
      minor={order.total}
      currency={currency}
      className={cn(
        'font-semibold',
        order.status === 'voided' ? 'text-ink-subtle line-through' : 'text-ink',
      )}
    />
  )
}
