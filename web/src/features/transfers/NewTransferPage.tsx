import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { ActionBar } from '@/components/ActionBar'
import { ErrorBanner } from '@/components/Banner'
import { BottomSheet } from '@/components/BottomSheet'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { ListGroup, ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SearchBar } from '@/components/SearchBar'
import { SelectField } from '@/components/SelectField'
import { Skeleton } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import { formatTransferNumber, TRANSFER_LIMITS } from '@/domain/transfers'
import { useBranchChoice } from '@/features/branches/selection'
import { matchesSearch, useItems } from '@/features/items/api'
import { useSupplies } from '@/features/supplies/api'
import { toAppError, type AppError } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useCreateTransfer, useTransferBranches } from './api'
import { useMayStockAt } from './shared'

interface DraftLine {
  /** "item:<id>" or "supply:<id>". */
  key: string
  quantity: string
}

/** Something a transfer can move: an item that counts its own stock, or a shared supply. */
interface StockOption {
  key: string
  kind: 'item' | 'supply'
  id: string
  name: string
  /** At the sending branch; null when this person can't see that branch's stock. */
  quantity: number | null
}

/** Starts a transfer: from one open branch to another, several items at once. */
export default function NewTransferPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const choice = useBranchChoice()
  const mayStockAt = useMayStockAt()
  const branches = useTransferBranches()
  const create = useCreateTransfer()

  const open = (branches.data ?? []).filter((branch) => branch.active)
  // Start from the branch being worked in, when this person may send from it.
  const startFrom =
    open.find((branch) => branch.id === choice.workBranchId && mayStockAt(branch.id)) ??
    open.find((branch) => mayStockAt(branch.id)) ??
    open[0]
  const [fromId, setFromId] = useState<string | null>(null)
  const [toId, setToId] = useState<string | null>(null)
  const from = fromId ?? startFrom?.id ?? ''
  const to = toId ?? open.find((branch) => branch.id !== from)?.id ?? ''
  const fromName = open.find((branch) => branch.id === from)?.name ?? 'the sending branch'

  // Stock at the sending branch, if this person can see it; otherwise just the names.
  const seesFrom = choice.branches.some((branch) => branch.id === from)
  const listBranch = seesFrom ? from : (choice.workBranchId ?? null)
  const items = useItems(listBranch, { enabled: !choice.loading })
  const supplies = useSupplies(listBranch, { enabled: !choice.loading })

  const [lines, setLines] = useState<DraftLine[]>([])
  const [note, setNote] = useState('')
  // One id per form: saving twice never makes two transfers.
  const [clientId] = useState(() => crypto.randomUUID())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<AppError | null>(null)

  const options: StockOption[] = [
    ...(items.data ?? [])
      .filter((item) => item.active && item.tracksOwnStock)
      .map((item) => ({
        key: `item:${item.id}`,
        kind: 'item' as const,
        id: item.id,
        name: item.name,
        quantity: seesFrom ? item.quantity : null,
      })),
    ...(supplies.data ?? [])
      .filter((supply) => supply.active)
      .map((supply) => ({
        key: `supply:${supply.id}`,
        kind: 'supply' as const,
        id: supply.id,
        name: supply.name,
        quantity: seesFrom ? supply.quantity : null,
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
    Number(line.quantity) <= TRANSFER_LIMITS.maxQuantity
      ? undefined
      : 'Enter how many to send, a whole number of at least 1.'
  const toError = from && to && from === to ? 'Choose a different branch to send to.' : undefined
  const branchOptions = open.map((branch) => ({ value: branch.id, label: branch.name }))

  const update = (key: string, quantity: string) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, quantity } : line)))

  const save = async () => {
    setShowErrors(true)
    setError(null)
    if (!from || !to || toError || lines.length === 0 || lines.some((line) => quantityError(line)))
      return
    try {
      const transfer = await create.mutateAsync({
        clientId,
        fromBranchId: from,
        toBranchId: to,
        note,
        lines: lines.map((line) => {
          const [kind, id = ''] = line.key.split(':')
          return {
            ...(kind === 'supply' ? { supplyId: id } : { itemId: id }),
            quantity: Number(line.quantity),
          }
        }),
      })
      toast({
        title: `Transfer ${formatTransferNumber(transfer.number)} started`,
        description: 'Nothing has moved yet: the sending branch sends it next.',
        tone: 'success',
      })
      await navigate(`/owner/transfers/${transfer.id}`, { replace: true })
    } catch (thrown) {
      setError(toAppError(thrown))
    }
  }

  let body
  if (branches.isPending || items.isPending || supplies.isPending) {
    body = <Skeleton className="h-48 w-full rounded-card" />
  } else if (branches.isError || items.isError || supplies.isError) {
    body = (
      <Panel>
        <ErrorState
          error={branches.error ?? items.error ?? supplies.error}
          onRetry={() =>
            void Promise.all([branches.refetch(), items.refetch(), supplies.refetch()])
          }
        />
      </Panel>
    )
  } else if (open.length < 2) {
    body = (
      <Panel>
        <EmptyState
          title="Transfers need two open branches"
          description="Stock moves between branches of your business. Open another branch first."
        />
      </Panel>
    )
  } else {
    body = (
      <div className="flex flex-col gap-5 desk:gap-4">
        <ErrorBanner error={error} />
        <Panel title="Branches" padding="lg">
          <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            <SelectField
              label="Send from"
              options={branchOptions}
              value={from}
              onChange={(event) => setFromId(event.target.value)}
            />
            <SelectField
              label="Send to"
              options={branchOptions}
              value={to}
              onChange={(event) => setToId(event.target.value)}
              error={showErrors ? toError : undefined}
            />
            <TextField
              label="Note"
              className="sm:col-span-2"
              autoComplete="off"
              maxLength={TRANSFER_LIMITS.noteMax}
              optional
              hint="For example why it is needed, or who is taking it."
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </Panel>

        <Panel title="Items to send" padding="none">
          {lines.length === 0 ? (
            <EmptyState title="Add the items to send" className="py-6" />
          ) : (
            <ul className="divide-y divide-line">
              {lines.map((line) => {
                const option = byKey.get(line.key)
                const name = option?.name ?? 'Unknown item'
                const more =
                  option?.quantity !== null &&
                  option?.quantity !== undefined &&
                  Number(line.quantity) > option.quantity
                return (
                  <li
                    key={line.key}
                    className="flex flex-col gap-3 p-4 sm:grid sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-start"
                  >
                    <div className="flex min-w-0 flex-col sm:self-center">
                      <span className="text-body font-medium break-words text-ink">{name}</span>
                      <span className="text-label font-normal text-ink-muted">
                        {option?.kind === 'supply' ? 'Supply · ' : ''}
                        {option?.quantity === null || option === undefined
                          ? `Stock at ${fromName} is checked when it is sent`
                          : `${option.quantity} at ${fromName} now`}
                      </span>
                      {more ? (
                        <span className="text-label font-medium text-warning">
                          More than {fromName} has now: it can send less when it sends it.
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-end gap-2">
                      <TextField
                        label="Quantity"
                        className="min-w-0 flex-1"
                        inputMode="numeric"
                        autoComplete="off"
                        value={line.quantity}
                        onChange={(event) => update(line.key, event.target.value)}
                        error={showErrors ? quantityError(line) : undefined}
                      />
                      <IconButton
                        label={`Remove ${name}`}
                        icon={Trash2}
                        onClick={() =>
                          setLines((current) => current.filter((entry) => entry.key !== line.key))
                        }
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
            loading={create.isPending}
            loadingLabel="Saving…"
            disabled={!online}
          >
            Start transfer
          </Button>
        </ActionBar>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 desk:gap-4">
      <PageHeader
        back={{ to: '/owner/transfers', label: 'Transfers' }}
        title="New transfer"
        subtitle="Move stock from one branch to another. Nothing moves until the sending branch sends it."
      />
      {body}

      <BottomSheet open={pickerOpen} onOpenChange={setPickerOpen} title="Add to the transfer">
        <div className="flex flex-col gap-3">
          <SearchBar
            value={search}
            onChange={setSearch}
            label="Search items and supplies"
            placeholder="Search items and supplies"
          />
          {choosable.length === 0 ? (
            <EmptyState
              title={options.length === 0 ? 'Nothing to send yet' : 'Nothing matches'}
              className="py-6"
            />
          ) : (
            <ListGroup>
              {choosable.map((option) => (
                <ListItem
                  key={option.key}
                  wrap
                  title={option.name}
                  subtitle={`${option.kind === 'supply' ? 'Supply · ' : ''}${
                    option.quantity === null
                      ? 'Counted at each branch'
                      : `${option.quantity} at ${fromName}`
                  }`}
                  onClick={() => {
                    setLines((current) => [...current, { key: option.key, quantity: '' }])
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
