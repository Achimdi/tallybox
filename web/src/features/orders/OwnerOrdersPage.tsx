import { ReceiptText } from 'lucide-react'
import { useState } from 'react'
import type { Order, OrderStatus } from '@/api/types'
import { Button } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { FilterChips } from '@/components/FilterChips'
import { ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SearchBar } from '@/components/SearchBar'
import { SelectField } from '@/components/SelectField'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { Tabs } from '@/components/Tabs'
import { TextField } from '@/components/TextField'
import { Toolbar } from '@/components/Toolbar'
import {
  formatOrderNumber,
  PAYMENT_METHODS,
  paymentMethodLabel,
  type PaymentMethod,
} from '@/domain/orders'
import { useCan } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { branchNameOf, useBranchChoice } from '@/features/branches/selection'
import { useStaffList } from '@/features/staff/api'
import { addDays, dateKey, formatDateTime, formatTime } from '@/lib/dates'
import { PRESETS, rangeFor, type Preset } from '@/lib/periods'
import { PendingSalesList } from '@/features/offline/PendingSales'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useHeldOrders, useOrderList } from './api'
import { HeldOrdersList, itemCount } from './HeldOrdersList'
import { OrderTotal } from './OrderTotal'

type Tab = 'orders' | 'held'

function OrdersTab() {
  const user = useSessionUser()
  const canSeeStaff = useCan()('manage_staff')
  const currency = user.currencyCode ?? 'NGN'
  const timezone = user.timezone ?? 'UTC'
  const today = dateKey(new Date(), timezone)
  // Who took what: the owner and managers know their staff; others just see names.
  const staff = useStaffList({ enabled: canSeeStaff })

  const [preset, setPreset] = useState<Preset>('today')
  const [customFrom, setCustomFrom] = useState(addDays(today, -6))
  const [customTo, setCustomTo] = useState(today)
  const [staffId, setStaffId] = useState('')
  const [status, setStatus] = useState<OrderStatus | ''>('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('')
  const [search, setSearch] = useState('')

  const online = useOnlineStatus()
  const choice = useBranchChoice()
  const range = rangeFor(preset, today) ?? { from: customFrom, to: customTo }
  const orders = useOrderList(
    {
      from: range.from,
      to: range.to,
      ...(choice.viewBranchId ? { branchId: choice.viewBranchId } : {}),
      ...(staffId ? { staffId } : {}),
      ...(status ? { status } : {}),
      ...(paymentMethod ? { paymentMethod } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
    },
    { enabled: !choice.loading },
  )

  const rows = orders.data?.pages.flatMap((page) => page.rows) ?? []
  const total = orders.data?.pages[0]?.total ?? 0
  const filtered = staffId !== '' || status !== '' || paymentMethod !== '' || search.trim() !== ''

  const showBranch = choice.multi && !choice.viewBranch
  const oneDay = range.from === range.to
  const when = (order: Order) =>
    (oneDay ? formatTime : formatDateTime)(new Date(order.createdAt), timezone)

  let list
  if (orders.isPending && !online) {
    list = (
      <Panel>
        <EmptyState
          title="You're offline"
          description="Recorded orders show here when you reconnect. Sales made offline are listed above."
        />
      </Panel>
    )
  } else if (orders.isPending) {
    list = <SkeletonList rows={5} label="Loading orders" />
  } else if (orders.isError) {
    list = (
      <Panel>
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      </Panel>
    )
  } else if (rows.length === 0) {
    list = (
      <Panel>
        <EmptyState
          title={filtered ? 'No orders match' : 'No orders in this period'}
          description={
            filtered
              ? 'Try clearing a filter.'
              : 'Orders appear here as soon as they are confirmed.'
          }
        />
      </Panel>
    )
  } else {
    list = (
      <div className="flex flex-col gap-3">
        <p className="text-label font-normal text-ink-muted" aria-live="polite">
          {total} {total === 1 ? 'order' : 'orders'}
        </p>
        <DataTable
          caption="Orders"
          rows={rows}
          rowKey={(order) => order.id}
          rowHref={(order) => `/owner/orders/${order.id}`}
          tableFrom="lg"
          columns={[
            {
              key: 'number',
              header: 'Order',
              className: 'whitespace-nowrap',
              cell: (order) => formatOrderNumber(order.orderNumber),
            },
            {
              key: 'when',
              header: oneDay ? 'Time' : 'Date and time',
              className: 'whitespace-nowrap text-ink-muted',
              cell: when,
            },
            ...(showBranch
              ? [
                  {
                    key: 'branch',
                    header: 'Branch',
                    from: 'xl' as const,
                    className: 'text-ink-muted',
                    cell: (order: Order) => branchNameOf(choice, order.branchId),
                  },
                ]
              : []),
            {
              key: 'staff',
              header: 'Taken by',
              from: 'lg' as const,
              cell: (order: Order) => order.staffName,
            },
            {
              key: 'items',
              header: 'Items',
              from: 'xl' as const,
              className: 'whitespace-nowrap text-ink-muted',
              cell: (order: Order) => itemCount(order.lines),
            },
            {
              key: 'payment',
              header: 'Payment',
              from: 'lg' as const,
              className: 'whitespace-nowrap',
              cell: (order: Order) => paymentMethodLabel(order.paymentMethod),
            },
            {
              key: 'status',
              header: 'Status',
              cell: (order: Order) => (
                <span className="flex flex-wrap items-center gap-1.5">
                  <StatusChip status={order.status} />
                  {order.offlineRef ? (
                    <StatusChip
                      status="sold_offline"
                      label={`Sold offline (${order.offlineRef})`}
                    />
                  ) : null}
                  {order.offlineFlags.length > 0 ? <StatusChip status="check_this" /> : null}
                </span>
              ),
            },
            {
              key: 'total',
              header: 'Total',
              align: 'right' as const,
              className: 'whitespace-nowrap',
              cell: (order: Order) => <OrderTotal order={order} currency={currency} />,
            },
          ]}
          mobileRow={(order) => (
            <ListItem
              to={`/owner/orders/${order.id}`}
              leading={<ReceiptText aria-hidden="true" className="icon" />}
              title={`${formatOrderNumber(order.orderNumber)} · ${when(order)}`}
              subtitle={[
                showBranch ? branchNameOf(choice, order.branchId) : null,
                order.staffName,
                itemCount(order.lines),
                paymentMethodLabel(order.paymentMethod),
                order.offlineRef ? `Sold offline (${order.offlineRef})` : null,
                order.offlineFlags.length > 0 ? 'Check this' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              trailing={
                order.status === 'voided' ? (
                  <StatusChip status="voided" />
                ) : (
                  <Money
                    minor={order.total}
                    currency={currency}
                    className="font-semibold text-ink"
                  />
                )
              }
            />
          )}
        />
        {orders.hasNextPage ? (
          <Button
            variant="secondary"
            className="self-center"
            onClick={() => void orders.fetchNextPage()}
            loading={orders.isFetchingNextPage}
            loadingLabel="Loading…"
          >
            Load more
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 desk:gap-3">
      <Toolbar className="justify-between gap-y-3">
        <FilterChips
          label="Period"
          options={PRESETS}
          value={preset}
          onChange={setPreset}
          className="min-w-0"
        />
        <BranchPicker mode="view" className="w-full sm:w-56" />
      </Toolbar>
      {preset === 'custom' ? (
        <div className="grid max-w-md grid-cols-2 gap-3">
          <TextField
            label="From"
            type="date"
            max={customTo}
            value={customFrom}
            onChange={(event) => setCustomFrom(event.target.value)}
          />
          <TextField
            label="To"
            type="date"
            min={customFrom}
            max={today}
            value={customTo}
            onChange={(event) => setCustomTo(event.target.value)}
          />
        </div>
      ) : null}
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] desk:gap-2">
        <SearchBar
          value={search}
          onChange={setSearch}
          label="Find an order number"
          placeholder="Order number, like 1042"
          className="sm:col-span-3 lg:col-span-1"
        />
        <SelectField
          label="Taken by"
          value={staffId}
          onChange={(event) => setStaffId(event.target.value)}
          options={[
            { value: '', label: 'Everyone' },
            { value: user.id, label: `${user.displayName} (you)` },
            ...(staff.data ?? []).map((member) => ({
              value: member.id,
              label: member.displayName,
            })),
          ]}
        />
        <SelectField
          label="Status"
          value={status}
          onChange={(event) => setStatus(event.target.value as OrderStatus | '')}
          options={[
            { value: '', label: 'All' },
            { value: 'completed', label: 'Completed' },
            { value: 'voided', label: 'Voided' },
          ]}
        />
        <SelectField
          label="Payment"
          value={paymentMethod}
          onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod | '')}
          options={[{ value: '', label: 'All' }, ...PAYMENT_METHODS]}
        />
      </div>
      {list}
    </div>
  )
}

/** Owner: every order in the business, filterable, plus everyone's held orders. */
export default function OwnerOrdersPage() {
  const held = useHeldOrders()
  const [tab, setTab] = useState<Tab>('orders')

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Orders" />
      <PendingSalesList />
      <Tabs
        label="Orders"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'orders', label: 'Orders', content: <OrdersTab /> },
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
