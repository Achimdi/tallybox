import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ErrorBanner } from '@/components/Banner'
import { ActionBar } from '@/components/ActionBar'
import { BottomSheet } from '@/components/BottomSheet'
import { Button } from '@/components/Button'
import { ListGroup, ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SearchBar } from '@/components/SearchBar'
import { Skeleton } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import { STOCK_LIMITS } from '@/domain/stock'
import { useSessionUser } from '@/features/auth/session'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'
import { matchesSearch, useItems } from '@/features/items/api'
import { useSupplies } from '@/features/supplies/api'
import { addDays, dateKey } from '@/lib/dates'
import { toAppError, type AppError } from '@/lib/errors'
import { parseMoney } from '@/lib/money'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useRestock } from './api'

interface DraftLine {
  /** "item:<id>" or "supply:<id>". */
  key: string
  quantity: string
  unitCost: string
}

/** Something a delivery can add to: an item that counts its own stock, or a shared supply. */
interface StockOption {
  key: string
  kind: 'item' | 'supply'
  id: string
  name: string
  quantity: number
}

/** Records one delivery: several items at once, each adding to stock, with a ledger entry each. */
export default function RestockPage() {
  const user = useSessionUser()
  const currency = user.currencyCode ?? 'NGN'
  const today = dateKey(new Date(), user.timezone ?? 'UTC')
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  // A delivery arrives at one open branch: the one being worked in.
  const choice = useBranchChoice()
  const items = useItems(choice.workBranchId, { enabled: !choice.loading })
  const supplies = useSupplies(choice.workBranchId, { enabled: !choice.loading })
  const restock = useRestock()
  const [params] = useSearchParams()

  const [lines, setLines] = useState<DraftLine[]>(() => {
    const item = params.get('item')
    const supply = params.get('supply')
    const key = item ? `item:${item}` : supply ? `supply:${supply}` : null
    return key ? [{ key, quantity: '', unitCost: '' }] : []
  })
  const [receivedOn, setReceivedOn] = useState(today)
  const [supplier, setSupplier] = useState('')
  const [note, setNote] = useState('')
  // One id per delivery form: saving twice never adds the stock twice.
  const [clientId] = useState(() => crypto.randomUUID())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<AppError | null>(null)

  // Items whose own stock isn't counted are restocked through their supplies instead.
  const options: StockOption[] = [
    ...(supplies.data ?? [])
      .filter((supply) => supply.active)
      .map((supply) => ({
        key: `supply:${supply.id}`,
        kind: 'supply' as const,
        id: supply.id,
        name: supply.name,
        quantity: supply.quantity,
      })),
    ...(items.data ?? [])
      .filter((item) => item.active && item.tracksOwnStock)
      .map((item) => ({
        key: `item:${item.id}`,
        kind: 'item' as const,
        id: item.id,
        name: item.name,
        quantity: item.quantity,
      })),
  ]
  const byKey = new Map(options.map((option) => [option.key, option]))
  const choosable = options.filter(
    (option) =>
      !lines.some((line) => line.key === option.key) && matchesSearch(option.name, search),
  )

  const quantityError = (line: DraftLine) =>
    /^\d+$/.test(line.quantity.trim()) &&
    Number(line.quantity) >= 1 &&
    Number(line.quantity) <= STOCK_LIMITS.maxRestockQuantity
      ? undefined
      : 'Enter how many arrived, a whole number of at least 1.'
  const costError = (line: DraftLine) =>
    line.unitCost.trim() === '' || parseMoney(line.unitCost, currency) !== null
      ? undefined
      : 'Enter an amount like 280.50'
  const dateError =
    receivedOn > today
      ? "A delivery can't be in the future."
      : receivedOn < addDays(today, -STOCK_LIMITS.restockMaxAgeDays)
        ? 'Use a date within the last year.'
        : undefined

  const update = (key: string, change: Partial<DraftLine>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)))

  const save = async () => {
    setShowErrors(true)
    setError(null)
    if (
      lines.length === 0 ||
      dateError ||
      lines.some((line) => quantityError(line) || costError(line))
    )
      return
    try {
      await restock.mutateAsync({
        clientId,
        receivedOn,
        supplier,
        note,
        branchId: choice.workBranchId,
        lines: lines.map((line) => {
          const [kind, id = ''] = line.key.split(':')
          return {
            ...(kind === 'supply' ? { supplyId: id } : { itemId: id }),
            quantity: Number(line.quantity),
            unitCost: line.unitCost.trim() === '' ? null : parseMoney(line.unitCost, currency),
          }
        }),
      })
      toast({
        title: `Delivery recorded: ${lines.length} ${lines.length === 1 ? 'item' : 'items'}`,
        tone: 'success',
      })
      await navigate('/owner/items')
    } catch (thrown) {
      setError(toAppError(thrown))
    }
  }

  let body
  if (items.isPending || supplies.isPending) {
    body = <Skeleton className="h-40 w-full rounded-card" />
  } else if (items.isError || supplies.isError) {
    body = (
      <ErrorState
        error={items.error ?? supplies.error}
        onRetry={() => void Promise.all([items.refetch(), supplies.refetch()])}
      />
    )
  } else {
    body = (
      <div className="flex flex-col gap-4">
        <ErrorBanner error={error} />
        <Panel title="Delivery" padding="lg">
          <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            <BranchPicker mode="work" label="Arrived at" className="w-full" />
            <TextField
              label="Date received"
              type="date"
              required
              max={today}
              value={receivedOn}
              onChange={(event) => setReceivedOn(event.target.value)}
              error={showErrors ? dateError : undefined}
            />
            <TextField
              label="Supplier"
              autoComplete="off"
              maxLength={STOCK_LIMITS.supplierMax}
              value={supplier}
              onChange={(event) => setSupplier(event.target.value)}
            />
            <TextField
              label="Note"
              autoComplete="off"
              maxLength={STOCK_LIMITS.noteMax}
              optional
              hint="For example the invoice number."
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </Panel>

        <Panel title="Items received" padding="none">
          {lines.length === 0 ? (
            <EmptyState title="Add the items that arrived" className="py-6" />
          ) : (
            <ul className="divide-y divide-line">
              {lines.map((line) => {
                const item = byKey.get(line.key)
                return (
                  <li
                    key={line.key}
                    className="flex flex-col gap-3 p-4 md:grid md:grid-cols-[minmax(0,1fr)_9rem_10rem_auto] md:items-start md:gap-3"
                  >
                    <div className="flex items-start justify-between gap-3 md:contents">
                      <div className="flex min-w-0 flex-col md:self-center">
                        <span className="text-body font-medium break-words text-ink">
                          {item?.name ?? 'Unknown item'}
                        </span>
                        <span className="text-label font-normal text-ink-muted">
                          {item
                            ? `${item.kind === 'supply' ? 'Supply · ' : ''}${item.quantity} in stock now`
                            : 'No longer on sale'}
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        aria-label={`Remove ${item?.name ?? 'item'}`}
                        className="md:order-last md:self-end"
                        onClick={() =>
                          setLines((current) => current.filter((entry) => entry.key !== line.key))
                        }
                        leadingIcon={<Trash2 aria-hidden="true" className="icon" />}
                      >
                        Remove
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 items-end gap-3 md:contents">
                      <TextField
                        label="Quantity received"
                        inputMode="numeric"
                        autoComplete="off"
                        value={line.quantity}
                        onChange={(event) => update(line.key, { quantity: event.target.value })}
                        error={showErrors ? quantityError(line) : undefined}
                      />
                      <TextField
                        label={`Unit cost (${currency})`}
                        inputMode="decimal"
                        autoComplete="off"
                        optional
                        value={line.unitCost}
                        onChange={(event) => update(line.key, { unitCost: event.target.value })}
                        error={showErrors ? costError(line) : undefined}
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="flex flex-col gap-2 border-t border-line p-4">
            <Button
              variant="secondary"
              className="sm:self-start"
              onClick={() => setPickerOpen(true)}
              leadingIcon={<Plus aria-hidden="true" className="icon" />}
            >
              Add item
            </Button>
            {showErrors && lines.length === 0 ? (
              <p className="text-label font-medium text-error-strong">Add at least one item.</p>
            ) : null}
          </div>
        </Panel>

        <ActionBar>
          <Button
            size="lg"
            onClick={() => void save()}
            loading={restock.isPending}
            loadingLabel="Saving…"
            disabled={!online}
          >
            Save delivery
          </Button>
        </ActionBar>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <PageHeader
        back={{ to: '/owner/items', label: 'Items' }}
        title="Restock"
        subtitle="Record a delivery of items or supplies. Each one's stock goes up by what arrived."
      />
      {body}

      <BottomSheet open={pickerOpen} onOpenChange={setPickerOpen} title="Add to the delivery">
        <div className="flex flex-col gap-3">
          <SearchBar
            value={search}
            onChange={setSearch}
            label="Search items and supplies"
            placeholder="Search items and supplies"
          />
          {choosable.length === 0 ? (
            <EmptyState
              title={options.length === 0 ? 'Nothing to restock yet' : 'Nothing matches'}
              className="py-6"
            />
          ) : (
            <ListGroup>
              {choosable.map((option) => (
                <ListItem
                  key={option.key}
                  wrap
                  title={option.name}
                  subtitle={`${option.kind === 'supply' ? 'Supply · ' : ''}${option.quantity} in stock`}
                  onClick={() => {
                    setLines((current) => [
                      ...current,
                      { key: option.key, quantity: '', unitCost: '' },
                    ])
                    setSearch('')
                    setPickerOpen(false)
                  }}
                />
              ))}
            </ListGroup>
          )}
        </div>
      </BottomSheet>
    </div>
  )
}
