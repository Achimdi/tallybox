import { Ban, PackageCheck, Send } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useParams } from 'react-router'
import type { StockTransfer } from '@/api/types'
import { Banner, ErrorBanner } from '@/components/Banner'
import { BackLink } from '@/components/BackLink'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { Skeleton } from '@/components/Skeleton'
import { ErrorState } from '@/components/states'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import {
  canCancel,
  canDispatch,
  canReceive,
  formatTransferNumber,
  missingOf,
  totalMissing,
  TRANSFER_LIMITS,
} from '@/domain/transfers'
import { useSessionUser } from '@/features/auth/session'
import { useItems } from '@/features/items/api'
import { useSupplies } from '@/features/supplies/api'
import { formatDateTime } from '@/lib/dates'
import { toAppError, type AppError } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useScrollsSideways } from '@/lib/useScrollsSideways'
import {
  useCancelTransfer,
  useDispatchTransfer,
  useReceiveTransfer,
  useTransfer,
  useTransferBranches,
} from './api'
import { branchName, TransferStatusChip, useMayStockAt } from './shared'

const wholeIn = (text: string, max: number) =>
  /^\d+$/.test(text.trim()) && Number(text) >= 0 && Number(text) <= max

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-label font-normal text-ink-muted">{label}</dt>
      <dd className="text-body break-words text-ink">{children}</dd>
    </div>
  )
}

/** The lines as they stand: asked for, sent, received and missing. */
function LinesTable({ transfer }: { transfer: StockTransfer }) {
  const { attach, props } = useScrollsSideways<HTMLDivElement>('Items', [transfer])
  const sent = transfer.lines.some((line) => line.quantityDispatched !== null)
  const received = transfer.status === 'received'
  const cell = 'py-2 pl-3 text-right text-body text-ink tabular-nums'
  return (
    <div ref={attach} {...props} className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-line text-label text-ink-muted">
            <th scope="col" className="pb-2 font-normal">
              Item
            </th>
            <th scope="col" className="pb-2 pl-3 text-right font-normal">
              Asked for
            </th>
            {sent ? (
              <th scope="col" className="pb-2 pl-3 text-right font-normal">
                Sent
              </th>
            ) : null}
            {received ? (
              <>
                <th scope="col" className="pb-2 pl-3 text-right font-normal">
                  Received
                </th>
                <th scope="col" className="pb-2 pl-3 text-right font-normal">
                  Missing
                </th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {transfer.lines.map((line) => (
            <tr key={line.id} className="align-top">
              <td className="py-2 pr-3 text-body break-words text-ink">
                {line.name}
                {line.supplyId ? (
                  <span className="block text-label font-normal text-ink-muted">Supply</span>
                ) : null}
              </td>
              <td className={cell}>{line.quantityRequested}</td>
              {sent ? <td className={cell}>{line.quantityDispatched ?? 0}</td> : null}
              {received ? (
                <>
                  <td className={cell}>{line.quantityReceived ?? 0}</td>
                  <td
                    className={`${cell} ${missingOf(line) > 0 ? 'font-semibold text-error-strong' : ''}`}
                  >
                    {missingOf(line)}
                  </td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The sending branch sends it: how many of each, never more than asked for. */
function SendForm({ transfer, fromName }: { transfer: StockTransfer; fromName: string }) {
  const toast = useToast()
  const online = useOnlineStatus()
  const dispatch = useDispatchTransfer()
  const items = useItems(transfer.fromBranchId)
  const supplies = useSupplies(transfer.fromBranchId)
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(transfer.lines.map((line) => [line.id, String(line.quantityRequested)])),
  )
  const [confirming, setConfirming] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<AppError | null>(null)

  const stockOf = (line: StockTransfer['lines'][number]) =>
    line.itemId
      ? items.data?.find((item) => item.id === line.itemId)?.quantity
      : supplies.data?.find((supply) => supply.id === line.supplyId)?.quantity
  const lineError = (line: StockTransfer['lines'][number]) =>
    wholeIn(quantities[line.id] ?? '', line.quantityRequested)
      ? undefined
      : `Enter 0 to ${line.quantityRequested}.`
  const total = transfer.lines.reduce((sum, line) => sum + Number(quantities[line.id] || 0), 0)
  const problems = (error?.details?.problems ?? []) as { name: string; available: number }[]

  const ask = () => {
    setShowErrors(true)
    if (transfer.lines.some((line) => lineError(line)) || total === 0) return
    setConfirming(true)
  }

  const send = () => {
    setError(null)
    dispatch.mutate(
      {
        transferId: transfer.id,
        lines: transfer.lines.map((line) => ({
          lineId: line.id,
          quantity: Number(quantities[line.id]),
        })),
      },
      {
        onSuccess: () =>
          toast({
            title: `Transfer ${formatTransferNumber(transfer.number)} sent`,
            description: `${total} left ${fromName}. The other branch adds what arrives.`,
            tone: 'success',
          }),
        onError: (thrown) => setError(toAppError(thrown)),
        onSettled: () => setConfirming(false),
      },
    )
  }

  return (
    <Panel title="Send it" description={`Count what is leaving ${fromName}.`} padding="lg">
      <div className="flex flex-col gap-4">
        {error?.code === 'insufficient_stock' && problems.length > 0 ? (
          <Banner
            tone="error"
            title={`Not enough at ${fromName}: ${problems
              .map((problem) => `${problem.name} (${problem.available} left)`)
              .join(', ')}`}
            description="Send less of it, or nothing of it, then try again."
          />
        ) : (
          <ErrorBanner error={error} />
        )}
        <ul className="divide-y divide-line">
          {transfer.lines.map((line) => {
            const stock = stockOf(line)
            return (
              <li
                key={line.id}
                className="flex flex-col gap-2 py-3 first:pt-0 sm:grid sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-start sm:gap-3"
              >
                <div className="flex min-w-0 flex-col sm:self-center">
                  <span className="text-body font-medium break-words text-ink">{line.name}</span>
                  <span className="text-label font-normal text-ink-muted">
                    Asked for {line.quantityRequested}
                    {stock === undefined ? '' : ` · ${stock} at ${fromName} now`}
                  </span>
                </div>
                <TextField
                  label="To send"
                  aria-label={`To send: ${line.name}`}
                  inputMode="numeric"
                  autoComplete="off"
                  value={quantities[line.id] ?? ''}
                  onChange={(event) =>
                    setQuantities((current) => ({ ...current, [line.id]: event.target.value }))
                  }
                  error={showErrors ? lineError(line) : undefined}
                />
              </li>
            )
          })}
        </ul>
        {showErrors && total === 0 ? (
          <p className="text-label font-medium text-error-strong">
            Send at least one, or cancel the transfer.
          </p>
        ) : null}
        <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button
            size="lg"
            onClick={ask}
            disabled={!online}
            leadingIcon={<Send aria-hidden="true" className="icon" />}
          >
            Send transfer
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Send ${formatTransferNumber(transfer.number)}?`}
        description={`${total} leave ${fromName}'s stock now. They are added at the other branch when it receives them.`}
        confirmLabel="Send transfer"
        loading={dispatch.isPending}
        onConfirm={send}
      />
    </Panel>
  )
}

/** The receiving branch counts what arrived; anything short needs a reason. */
function ReceiveForm({ transfer, toName }: { transfer: StockTransfer; toName: string }) {
  const toast = useToast()
  const online = useOnlineStatus()
  const receive = useReceiveTransfer()
  const sentLines = transfer.lines.filter((line) => (line.quantityDispatched ?? 0) > 0)
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(sentLines.map((line) => [line.id, String(line.quantityDispatched ?? 0)])),
  )
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<AppError | null>(null)

  const lineError = (line: StockTransfer['lines'][number]) =>
    wholeIn(quantities[line.id] ?? '', line.quantityDispatched ?? 0)
      ? undefined
      : `Enter 0 to ${line.quantityDispatched ?? 0}.`
  const counted = sentLines.map((line) => ({
    ...line,
    quantityReceived: wholeIn(quantities[line.id] ?? '', line.quantityDispatched ?? 0)
      ? Number(quantities[line.id])
      : (line.quantityDispatched ?? 0),
  }))
  const missing = totalMissing(counted)
  const arrived = counted.reduce((sum, line) => sum + line.quantityReceived, 0)
  const noteError =
    missing > 0 && note.trim() === '' ? 'Say what happened to the missing ones.' : undefined

  const ask = () => {
    setShowErrors(true)
    if (sentLines.some((line) => lineError(line)) || noteError) return
    setConfirming(true)
  }

  const save = () => {
    setError(null)
    receive.mutate(
      {
        transferId: transfer.id,
        lines: sentLines.map((line) => ({
          lineId: line.id,
          quantity: Number(quantities[line.id]),
        })),
        discrepancyNote: note,
      },
      {
        onSuccess: () =>
          toast({
            title: `Transfer ${formatTransferNumber(transfer.number)} received`,
            description:
              missing > 0
                ? `${arrived} added at ${toName}; ${missing} written off as lost.`
                : `${arrived} added at ${toName}.`,
            tone: 'success',
          }),
        onError: (thrown) => setError(toAppError(thrown)),
        onSettled: () => setConfirming(false),
      },
    )
  }

  return (
    <Panel title="Receive it" description={`Count what arrived at ${toName}.`} padding="lg">
      <div className="flex flex-col gap-4">
        <ErrorBanner error={error} />
        <ul className="divide-y divide-line">
          {sentLines.map((line) => {
            const short = (line.quantityDispatched ?? 0) - Number(quantities[line.id] || 0)
            return (
              <li
                key={line.id}
                className="flex flex-col gap-2 py-3 first:pt-0 sm:grid sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-start sm:gap-3"
              >
                <div className="flex min-w-0 flex-col sm:self-center">
                  <span className="text-body font-medium break-words text-ink">{line.name}</span>
                  <span className="text-label font-normal text-ink-muted">
                    Sent {line.quantityDispatched}
                    {short > 0 && !lineError(line) ? (
                      <span className="font-semibold text-error-strong"> · {short} missing</span>
                    ) : null}
                  </span>
                </div>
                <TextField
                  label="Arrived"
                  aria-label={`Arrived: ${line.name}`}
                  inputMode="numeric"
                  autoComplete="off"
                  value={quantities[line.id] ?? ''}
                  onChange={(event) =>
                    setQuantities((current) => ({ ...current, [line.id]: event.target.value }))
                  }
                  error={showErrors ? lineError(line) : undefined}
                />
              </li>
            )
          })}
        </ul>
        <TextField
          label="What happened to the missing ones"
          autoComplete="off"
          maxLength={TRANSFER_LIMITS.discrepancyNoteMax}
          optional={missing === 0}
          required={missing > 0}
          hint={
            missing > 0
              ? `${missing} did not arrive: they are written off as lost, at neither branch.`
              : 'Only needed when less arrived than was sent.'
          }
          value={note}
          onChange={(event) => setNote(event.target.value)}
          error={showErrors ? noteError : undefined}
        />
        <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button
            size="lg"
            onClick={ask}
            disabled={!online}
            leadingIcon={<PackageCheck aria-hidden="true" className="icon" />}
          >
            Confirm receipt
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Receive ${formatTransferNumber(transfer.number)} at ${toName}?`}
        description={`${arrived} ${arrived === 1 ? 'is' : 'are'} added to ${toName}'s stock.${
          missing > 0
            ? ` ${missing} missing ${missing === 1 ? 'is' : 'are'} written off as lost.`
            : ''
        } This can't be undone.`}
        confirmLabel="Confirm receipt"
        loading={receive.isPending}
        onConfirm={save}
      />
    </Panel>
  )
}

/** One transfer: what it moves, where it stands, and the next step for this person. */
export default function TransferDetailPage() {
  const { transferId = '' } = useParams()
  const user = useSessionUser()
  const timezone = user.timezone ?? 'UTC'
  const toast = useToast()
  const online = useOnlineStatus()
  const transfer = useTransfer(transferId)
  const branches = useTransferBranches()
  const mayStockAt = useMayStockAt()
  const cancel = useCancelTransfer()
  const [cancelling, setCancelling] = useState(false)

  if (transfer.isPending) {
    return (
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading transfer</span>
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-48 w-full rounded-card" />
      </div>
    )
  }
  if (transfer.isError) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink to="/owner/transfers" label="Transfers" />
        <ErrorState
          headingLevel={1}
          error={transfer.error}
          onRetry={() => void transfer.refetch()}
        />
      </div>
    )
  }

  const data = transfer.data
  const number = formatTransferNumber(data.number)
  const fromName = branchName(branches.data, data.fromBranchId)
  const toName = branchName(branches.data, data.toBranchId)
  const sending = canDispatch(data.status) && mayStockAt(data.fromBranchId)
  const receiving = canReceive(data.status) && mayStockAt(data.toBranchId)
  const mayCancel =
    canCancel(data.status) && (mayStockAt(data.fromBranchId) || mayStockAt(data.toBranchId))
  const at = (iso: string | null) => (iso ? formatDateTime(new Date(iso), timezone) : '')

  const stop = () =>
    cancel.mutate(data.id, {
      onSuccess: () => toast({ title: `Transfer ${number} cancelled`, tone: 'success' }),
      onError: (thrown) => {
        const error = toAppError(thrown)
        toast({
          title:
            error.code === 'transfer_dispatched' ? 'It was already sent' : "Couldn't cancel it",
          description: error.code === 'transfer_dispatched' ? 'Receive it instead.' : 'Try again.',
          tone: 'error',
        })
      },
      onSettled: () => setCancelling(false),
    })

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 desk:gap-4">
      <PageHeader
        back={{ to: '/owner/transfers', label: 'Transfers' }}
        title={`Transfer ${number}`}
        meta={<TransferStatusChip status={data.status} />}
        subtitle={`${fromName} → ${toName}`}
        actions={
          mayCancel ? (
            <Button
              variant="danger-ghost"
              onClick={() => setCancelling(true)}
              disabled={!online}
              leadingIcon={<Ban aria-hidden="true" className="icon" />}
            >
              Cancel transfer
            </Button>
          ) : null
        }
      />

      {data.status === 'pending' && !sending ? (
        <Banner
          tone="info"
          title={`Waiting for ${fromName} to send it`}
          description="Nothing has moved yet. Someone at the sending branch sends it from this page."
        />
      ) : null}
      {data.status === 'in_transit' && !receiving ? (
        <Banner
          tone="warning"
          title={`On its way to ${toName}`}
          description={`It has left ${fromName}. ${toName} adds it to its stock when it counts what arrived.`}
        />
      ) : null}
      {data.status === 'received' && data.discrepancyNote ? (
        <Banner
          tone="warning"
          title={`${totalMissing(data.lines)} did not arrive`}
          description={`Written off as lost: ${data.discrepancyNote}`}
        />
      ) : null}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] desk:gap-4">
        <div className="flex min-w-0 flex-col gap-5 desk:gap-4">
          {sending ? <SendForm key={data.id} transfer={data} fromName={fromName} /> : null}
          {receiving ? <ReceiveForm key={data.id} transfer={data} toName={toName} /> : null}
          <Panel title="Items">
            <LinesTable transfer={data} />
          </Panel>
        </div>
        <Panel title="History">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 desk:gap-3">
            <Detail label="Started">
              {at(data.createdAt)} by {data.createdByName}
            </Detail>
            {data.dispatchedAt ? (
              <Detail label={`Sent from ${fromName}`}>
                {at(data.dispatchedAt)} by {data.dispatchedByName}
              </Detail>
            ) : null}
            {data.receivedAt ? (
              <Detail label={`Received at ${toName}`}>
                {at(data.receivedAt)} by {data.receivedByName}
              </Detail>
            ) : null}
            {data.cancelledAt ? (
              <Detail label="Cancelled">
                {at(data.cancelledAt)} by {data.cancelledByName}
              </Detail>
            ) : null}
            {data.note ? <Detail label="Note">{data.note}</Detail> : null}
            {data.discrepancyNote ? (
              <Detail label="What happened to the missing ones">{data.discrepancyNote}</Detail>
            ) : null}
          </dl>
        </Panel>
      </div>

      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={`Cancel ${number}?`}
        description="Nothing was sent, so no stock changes. The transfer stays on record as cancelled."
        confirmLabel="Cancel transfer"
        cancelLabel="Keep it"
        tone="danger"
        loading={cancel.isPending}
        onConfirm={stop}
      />
    </div>
  )
}
