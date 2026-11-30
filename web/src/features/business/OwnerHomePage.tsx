import {
  Ban,
  Banknote,
  CirclePlus,
  Package,
  PackagePlus,
  ReceiptText,
  Truck,
  UserPlus,
} from 'lucide-react'
import { Banner } from '@/components/Banner'
import { ButtonLink } from '@/components/Button'
import { ListGroup, ListItem } from '@/components/ListItem'
import { Money } from '@/components/Money'
import { Panel } from '@/components/Panel'
import { Skeleton } from '@/components/Skeleton'
import { StatCard } from '@/components/StatCard'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { ACCESS_GRACE_DAYS, accessEndsSoon, DAY_MS, daysUntilAccessEnds } from '@/domain/access'
import { PAYMENT_METHODS } from '@/domain/orders'
import { trendAgainst } from '@/domain/reports'
import { Can, useCan } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'
import { useItems } from '@/features/items/api'
import { useStaffList } from '@/features/staff/api'
import { SUPPORT_EMAIL } from '@/lib/config'
import { formatDate, formatDateKey } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { stockStatus } from '@/lib/stock'
import { useDashboard } from './api'
import { BranchesToday } from './BranchesToday'

/** A list inside a panel: the panel draws the frame. */
const IN_PANEL = 'rounded-none border-0'

/**
 * The owner's first screen: today's figures first, then what needs attention
 * (low stock beside how people paid and what sold), each branch, and the
 * everyday actions in the header.
 */
export default function OwnerHomePage() {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const timezone = user.timezone ?? 'UTC'
  const choice = useBranchChoice()
  const dashboard = useDashboard(choice.viewBranchId, { enabled: !choice.loading })
  const items = useItems(choice.stockBranchId, { enabled: !choice.loading })
  const can = useCan()
  const owner = can('owner')
  const staff = useStaffList({ enabled: owner })

  const daysLeft = daysUntilAccessEnds(user.accessEndsAt, new Date())
  // Getting set up and the access period are the owner's business.
  const showAccessBanner = owner && accessEndsSoon(user.accessEndsAt, new Date())
  const needsItems = owner && items.data !== undefined && items.data.length === 0
  const needsStaff = owner && staff.data !== undefined && staff.data.length === 0
  const endsOn = user.accessEndsAt ? new Date(user.accessEndsAt) : null

  return (
    <div className="flex flex-col gap-5 desk:gap-6">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-title-lg text-ink">Dashboard</h1>
          <p className="text-body text-ink-muted">
            {dashboard.data ? formatDateKey(dashboard.data.today.dateKey) : 'Today'}
            {choice.viewBranch
              ? ` · ${choice.viewBranch.name}`
              : choice.multi
                ? ' · All branches'
                : ''}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-end gap-x-2 gap-y-3 sm:w-auto">
          <BranchPicker mode="view" className="w-full sm:w-56" />
          {can('sell') || can('stock') ? (
            <nav
              aria-label="Quick actions"
              className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto"
            >
              <Can action="sell">
                <ButtonLink
                  to="/owner/new-order"
                  className="col-span-2"
                  leadingIcon={<CirclePlus aria-hidden="true" className="icon" />}
                >
                  New order
                </ButtonLink>
              </Can>
              <Can action="stock">
                <ButtonLink
                  to="/owner/restock"
                  variant="secondary"
                  leadingIcon={<Truck aria-hidden="true" className="icon" />}
                >
                  Restock
                </ButtonLink>
              </Can>
              <Can action="owner">
                <ButtonLink
                  to="/owner/items/new"
                  variant="secondary"
                  leadingIcon={<PackagePlus aria-hidden="true" className="icon" />}
                >
                  Add item
                </ButtonLink>
              </Can>
            </nav>
          ) : null}
        </div>
      </header>

      {showAccessBanner && endsOn && daysLeft !== null ? (
        <Banner
          tone="warning"
          title={
            daysLeft >= 0
              ? `Your Tallybox access ends on ${formatDate(endsOn, timezone)}`
              : `Your Tallybox access ended on ${formatDate(endsOn, timezone)}`
          }
          description={
            daysLeft >= 0
              ? `Contact ${SUPPORT_EMAIL}`
              : `You can keep working until ${formatDate(new Date(endsOn.getTime() + ACCESS_GRACE_DAYS * DAY_MS), timezone)}. Contact ${SUPPORT_EMAIL}`
          }
        />
      ) : null}

      {needsItems || needsStaff ? (
        <Panel title="Get set up" padding="none">
          <ListGroup className={IN_PANEL}>
            <ListItem
              to="/owner/items/new"
              leading={<Package aria-hidden="true" className="icon" />}
              title="Add your first items"
              subtitle="What you sell, with prices and stock"
              trailing={needsItems ? undefined : <StatusChip status="completed" label="Done" />}
            />
            <ListItem
              to="/owner/staff/new"
              leading={<UserPlus aria-hidden="true" className="icon" />}
              title="Create a staff account"
              subtitle={`Staff sign in with your business code: ${user.businessCode ?? ''}`}
              trailing={needsStaff ? undefined : <StatusChip status="completed" label="Done" />}
            />
          </ListGroup>
        </Panel>
      ) : null}

      {dashboard.isPending ? (
        <div role="status" className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <span className="sr-only">Loading today&apos;s figures</span>
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-28 rounded-card" />
          ))}
        </div>
      ) : dashboard.isError ? (
        <Panel>
          <ErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} />
        </Panel>
      ) : (
        <>
          <section aria-label="Today" className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <StatCard
              label="Sales today"
              icon={Banknote}
              value={<Money minor={dashboard.data.today.sales} currency={currency} />}
              trend={trendAgainst(
                dashboard.data.today.sales,
                dashboard.data.yesterday.sales,
                'percent',
              )}
              className="col-span-2 md:col-span-1"
            />
            <StatCard
              label="Orders"
              icon={ReceiptText}
              value={dashboard.data.today.orders}
              trend={trendAgainst(
                dashboard.data.today.orders,
                dashboard.data.yesterday.orders,
                'count',
              )}
            />
            <StatCard
              label="Voided"
              icon={Ban}
              value={dashboard.data.today.voided}
              trend={{
                direction: 'flat',
                label:
                  dashboard.data.today.voided > 0
                    ? `${formatMoney(dashboard.data.today.voidedTotal, currency)} voided`
                    : 'None today',
              }}
            />
          </section>

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <Panel
              padding="none"
              title={
                choice.stockBranch ? `Low on stock at ${choice.stockBranch.name}` : 'Low on stock'
              }
              actions={
                can('stock') ? (
                  <ButtonLink to="/owner/restock" variant="ghost" size="sm">
                    Restock
                  </ButtonLink>
                ) : undefined
              }
            >
              {dashboard.data.lowStock.length === 0 && dashboard.data.lowSupplies.length === 0 ? (
                <EmptyState title="Nothing is running low" className="py-6" />
              ) : (
                <ListGroup className={IN_PANEL}>
                  {dashboard.data.lowSupplies.map((supply) => {
                    const status = stockStatus(supply.quantity, supply.lowStockLevel)
                    return (
                      <ListItem
                        key={supply.id}
                        to={`/owner/supplies/${supply.id}`}
                        title={supply.name}
                        subtitle={`Shared supply · low-stock level ${supply.lowStockLevel}`}
                        trailing={
                          <StatusChip
                            status={status}
                            label={
                              status === 'out_of_stock' ? 'Out of stock' : `${supply.quantity} left`
                            }
                          />
                        }
                      />
                    )
                  })}
                  {dashboard.data.lowStock.map((item) => {
                    const status = stockStatus(item.quantity, item.lowStockLevel)
                    return (
                      <ListItem
                        key={item.id}
                        to={`/owner/items/${item.id}`}
                        title={item.name}
                        subtitle={`Low-stock level: ${item.lowStockLevel}`}
                        trailing={
                          <StatusChip
                            status={status}
                            label={
                              status === 'out_of_stock' ? 'Out of stock' : `${item.quantity} left`
                            }
                          />
                        }
                      />
                    )
                  })}
                </ListGroup>
              )}
            </Panel>

            <Panel title="Payment methods today">
              {dashboard.data.today.sales === 0 ? (
                <p className="text-body text-ink-muted">No sales yet today.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {PAYMENT_METHODS.map((method) => {
                    const amount = dashboard.data.today.byPaymentMethod[method.value]
                    const share = Math.round((amount / dashboard.data.today.sales) * 100)
                    return (
                      <li key={method.value} className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <span className="text-body text-ink">{method.label}</span>
                          <span className="text-body text-ink">
                            <Money minor={amount} currency={currency} className="font-semibold" />
                            <span className="text-label font-normal text-ink-muted">
                              {' '}
                              · {share}%
                            </span>
                          </span>
                        </div>
                        <div
                          className="h-2 overflow-hidden rounded-full bg-surface-sunken"
                          aria-hidden="true"
                        >
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${share}%` }}
                          />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Panel>

            <Panel title="Top items today" padding="none">
              {dashboard.data.topItemsToday.length === 0 ? (
                <p className="px-4 py-3 text-body text-ink-muted">Nothing sold yet today.</p>
              ) : (
                <ListGroup className={IN_PANEL}>
                  {dashboard.data.topItemsToday.map((entry) => (
                    <ListItem
                      key={entry.itemId}
                      to={`/owner/items/${entry.itemId}`}
                      title={entry.name}
                      subtitle={`${entry.quantity} sold`}
                      trailing={
                        <Money
                          minor={entry.sales}
                          currency={currency}
                          className="font-semibold text-ink"
                        />
                      }
                    />
                  ))}
                </ListGroup>
              )}
            </Panel>
          </div>
        </>
      )}

      {choice.multi && !choice.viewBranch ? <BranchesToday branches={choice.branches} /> : null}
    </div>
  )
}
