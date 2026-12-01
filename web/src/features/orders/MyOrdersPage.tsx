import { ReceiptText } from 'lucide-react'
import { useState } from 'react'
import type { Order } from '@/api/types'
import { ButtonLink } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { Tabs } from '@/components/Tabs'
import { formatOrderNumber, paymentMethodLabel } from '@/domain/orders'
import { useSessionUser } from '@/features/auth/session'
import { PendingSalesList } from '@/features/offline/PendingSales'
import { formatTime } from '@/lib/dates'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useHeldOrders, useMyOrders } from './api'
import { HeldOrdersList, itemCount } from './HeldOrdersList'
import { OrderTotal } from './OrderTotal'
import { portalBase } from './portal'

type Tab = 'today' | 'held'

/**
 * Today's orders taken by the signed-in person, and their held orders.
 * There is no day total here: staff do not see sales totals.
 */
export default function MyOrdersPage() {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const timezone = user.timezone ?? 'UTC'
  const base = portalBase(user)
  const orders = useMyOrders()
  const held = useHeldOrders()
  const [tab, setTab] = useState<Tab>('today')
  const online = useOnlineStatus()

  const time = (order: Order) => formatTime(new Date(order.createdAt), timezone)

  const todayContent =
    orders.isPending && !online ? (
      <Panel>
        <EmptyState
          title="You're offline"
          description="Recorded orders show here when you reconnect. Sales made offline are listed above."
        />
      </Panel>
    ) : orders.isPending ? (
      <SkeletonList rows={4} label="Loading orders" />
    ) : orders.isError ? (
      <Panel>
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      </Panel>
    ) : orders.data.length === 0 ? (
      <Panel>
        <EmptyState
          title="No orders yet today"
          action={<ButtonLink to={`${base}/new-order`}>New order</ButtonLink>}
        />
      </Panel>
    ) : (
      <DataTable
        caption="Today's orders"
        rows={orders.data}
        rowKey={(order) => order.id}
        rowHref={(order) => `${base}/orders/${order.id}`}
        tableFrom="lg"
        columns={[
          {
            key: 'number',
            header: 'Order',
            className: 'whitespace-nowrap',
            cell: (order) => formatOrderNumber(order.orderNumber),
          },
          {
            key: 'time',
            header: 'Time',
            className: 'whitespace-nowrap text-ink-muted',
            cell: time,
          },
          {
            key: 'items',
            header: 'Items',
            from: 'lg',
            className: 'whitespace-nowrap text-ink-muted',
            cell: (order) => itemCount(order.lines),
          },
          {
            key: 'payment',
            header: 'Payment',
            className: 'whitespace-nowrap',
            cell: (order) => paymentMethodLabel(order.paymentMethod),
          },
          {
            key: 'customer',
            header: 'Customer',
            from: 'lg',
            className: 'text-ink-muted',
            cell: (order) => order.customerName ?? '—',
          },
          {
            key: 'status',
            header: 'Status',
            cell: (order) => <StatusChip status={order.status} />,
          },
          {
            key: 'total',
            header: 'Total',
            align: 'right',
            className: 'whitespace-nowrap',
            cell: (order) => <OrderTotal order={order} currency={currency} />,
          },
        ]}
        mobileRow={(order) => (
          <ListItem
            to={`${base}/orders/${order.id}`}
            leading={<ReceiptText aria-hidden="true" className="icon" />}
            title={`${formatOrderNumber(order.orderNumber)} · ${time(order)}`}
            subtitle={[
              itemCount(order.lines),
              paymentMethodLabel(order.paymentMethod),
              order.customerName,
            ]
              .filter(Boolean)
              .join(' · ')}
            trailing={
              order.status === 'voided' ? (
                <StatusChip status="voided" />
              ) : (
                <Money minor={order.total} currency={currency} className="font-semibold text-ink" />
              )
            }
          />
        )}
      />
    )

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="My orders" />
      <PendingSalesList />
      <Tabs
        label="Orders"
        value={tab}
        onChange={setTab}
        tabs={[
          {
            value: 'today',
            label: 'Today',
            ...(orders.data ? { count: orders.data.length } : {}),
            content: todayContent,
          },
          {
            value: 'held',
            label: 'Held',
            ...(held.data ? { count: held.data.length } : {}),
            content: <HeldOrdersList />,
          },
        ]}
      />
    </div>
  )
}
