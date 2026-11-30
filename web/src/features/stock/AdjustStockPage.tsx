import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Banner, ErrorBanner } from '@/components/Banner'
import { ActionBar } from '@/components/ActionBar'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FilterChips } from '@/components/FilterChips'
import { PageHeader } from '@/components/PageHeader'
import { Skeleton } from '@/components/Skeleton'
import { ErrorState } from '@/components/states'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import {
  ADJUST_REASONS,
  adjustReasonLabel,
  describeAdjustment,
  STOCK_LIMITS,
  type AdjustReason,
} from '@/domain/stock'
import { BranchPicker } from '@/features/branches/BranchPicker'
import { useBranchChoice } from '@/features/branches/selection'
import { useItems } from '@/features/items/api'
import { useSupplies } from '@/features/supplies/api'
import { AppError, toAppError } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useAdjustStock } from './api'

/** What is being counted: an item's own stock or a shared supply. */
interface AdjustTarget {
  kind: 'item' | 'supply'
  id: string
  name: string
  quantity: number
  /** Where to go after saving. */
  home: string
  /** The branch being counted (null: the main branch of a one-branch business). */
  branchId: string | null
}

function AdjustForm({ item }: { item: AdjustTarget }) {
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const adjust = useAdjustStock()
  // The number shown when counting started. If stock changes meanwhile, saving is refused.
  const [expected, setExpected] = useState(item.quantity)
  const [counted, setCounted] = useState('')
  const [reason, setReason] = useState<AdjustReason | null>(null)
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [changedTo, setChangedTo] = useState<number | null>(null)

  const countedValid = /^\d+$/.test(counted.trim()) && Number(counted) <= STOCK_LIMITS.maxQuantity
  const countedNumber = countedValid ? Number(counted) : null
  const difference = countedNumber === null ? null : describeAdjustment(expected, countedNumber)
  const noteMissing = reason === 'other' && note.trim() === ''

  const askToSave = () => {
    setShowErrors(true)
    if (countedNumber === null || difference === null || reason === null || noteMissing) return
    setConfirming(true)
  }

  const save = async () => {
    if (countedNumber === null || reason === null) return
    setError(null)
    try {
      await adjust.mutateAsync({
        ...(item.kind === 'supply' ? { supplyId: item.id } : { itemId: item.id }),
        countedQuantity: countedNumber,
        expectedQuantity: expected,
        reason,
        note,
        branchId: item.branchId,
      })
      setConfirming(false)
      toast({
        title: 'Stock adjusted',
        description: `${item.name}: now ${countedNumber}.`,
        tone: 'success',
      })
      await navigate(item.home)
    } catch (thrown) {
      setConfirming(false)
      const appError = toAppError(thrown)
      const now = appError.details?.quantity
      if (appError.code === 'conflict' && typeof now === 'number') setChangedTo(now)
      else setError(appError)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {changedTo !== null ? (
        <Banner
          tone="error"
          title={`Stock changed while you were counting. It's now ${changedTo}.`}
          description="A sale or a delivery happened meanwhile. Check your count against the new number, then save again."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setExpected(changedTo)
                setChangedTo(null)
              }}
            >
              Use the new number
            </Button>
          }
        />
      ) : null}
      <ErrorBanner error={error} />

      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
        <div className="rounded-card border border-line bg-surface-raised p-4">
          <p className="text-label font-normal text-ink-muted">Tallybox says you have</p>
          <p className="text-display text-ink tabular-nums">{expected}</p>
        </div>

        <TextField
          label="What you counted"
          inputMode="numeric"
          autoComplete="off"
          value={counted}
          onChange={(event) => setCounted(event.target.value)}
          error={
            showErrors && countedNumber === null
              ? 'Enter the number you counted, a whole number.'
              : showErrors && difference === null
                ? 'That is the same as now: nothing to adjust.'
                : undefined
          }
        />
      </div>
      <p aria-live="polite" className="min-h-6 text-body-lg font-semibold text-ink">
        {difference ? `Difference: ${difference}` : ''}
      </p>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-label text-ink">Reason</legend>
        <FilterChips
          label="Reason"
          options={ADJUST_REASONS}
          value={reason ?? ('' as AdjustReason)}
          onChange={setReason}
        />
        {showErrors && reason === null ? (
          <p className="text-label font-medium text-error-strong">Choose a reason.</p>
        ) : null}
      </fieldset>

      <TextField
        label="Note"
        autoComplete="off"
        maxLength={STOCK_LIMITS.noteMax}
        hint={reason === 'other' ? 'Required: say what happened.' : 'Optional. Say what happened.'}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        error={showErrors && noteMissing ? 'Add a few words about what happened.' : undefined}
      />

      <ActionBar>
        <Button size="lg" onClick={askToSave} disabled={!online}>
          Save adjustment
        </Button>
      </ActionBar>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Adjust ${item.name}?`}
        description={`${difference ?? ''}. Reason: ${reason ? adjustReasonLabel(reason).toLowerCase() : ''}. This is recorded permanently in the stock ledger.`}
        confirmLabel="Save adjustment"
        loading={adjust.isPending}
        onConfirm={() => void save()}
      />
    </div>
  )
}

/**
 * Sets an item's own stock, or a shared supply, to what was actually counted,
 * with a reason. Serves /owner/items/:itemId/adjust and /owner/supplies/:supplyId/adjust.
 */
export default function AdjustStockPage() {
  const { itemId, supplyId } = useParams()
  // A count is made at one open branch, against that branch's stock.
  const choice = useBranchChoice()
  const branchId = choice.workBranchId
  const items = useItems(branchId, { enabled: !choice.loading })
  const supplies = useSupplies(branchId, { enabled: !choice.loading })
  const forSupply = supplyId !== undefined
  const query = forSupply ? supplies : items
  const home = forSupply ? `/owner/supplies/${supplyId}` : `/owner/items/${itemId ?? ''}`

  let target: AdjustTarget | null = null
  if (forSupply) {
    const supply = supplies.data?.find((candidate) => candidate.id === supplyId)
    if (supply) {
      target = {
        kind: 'supply',
        id: supply.id,
        name: supply.name,
        quantity: supply.quantity,
        home,
        branchId,
      }
    }
  } else {
    const item = items.data?.find((candidate) => candidate.id === itemId)
    // Items that don't count their own stock are adjusted through their supplies.
    // Archived stock can still be counted.
    if (item?.tracksOwnStock) {
      target = {
        kind: 'item',
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        home,
        branchId,
      }
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <PageHeader
        back={{ to: home, label: forSupply ? 'Supply' : 'Item' }}
        title="Adjust stock"
        subtitle={target ? <span className="break-words">{target.name}</span> : undefined}
      />
      <BranchPicker mode="work" label="Counted at" />
      {query.isPending ? (
        <Skeleton className="h-48 w-full rounded-card" />
      ) : query.isError || !target ? (
        <ErrorState error={query.error ?? new AppError('not_found')} />
      ) : (
        <AdjustForm key={`${target.id}:${branchId ?? 'main'}`} item={target} />
      )}
    </div>
  )
}
