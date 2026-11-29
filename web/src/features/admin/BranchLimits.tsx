import { useState } from 'react'
import type { AdminBusinessDetail } from '@/api/types'
import { ErrorBanner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { CheckboxField } from '@/components/CheckboxField'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import { BRANCH_LIMITS, isValidMaxBranches } from '@/domain/branches'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useSetBranchLimits } from './api'

/**
 * Whether a business may run more than one branch, and how many may be open.
 * Lowering the limit closes nothing: it only stops more branches opening.
 */
export function BranchLimits({ business }: { business: AdminBusinessDetail }) {
  const online = useOnlineStatus()
  const toast = useToast()
  const save = useSetBranchLimits()
  const [enabled, setEnabled] = useState(business.branchesEnabled)
  const [max, setMax] = useState(String(Math.max(business.maxBranches, 1)))
  const [showErrors, setShowErrors] = useState(false)

  const maxNumber = /^\d+$/.test(max.trim()) ? Number(max) : Number.NaN
  const maxError = isValidMaxBranches(maxNumber)
    ? undefined
    : `Enter a whole number from 1 to ${BRANCH_LIMITS.maxBranches}.`
  const changed = enabled !== business.branchesEnabled || maxNumber !== business.maxBranches

  const submit = () => {
    setShowErrors(true)
    if (maxError) return
    save.mutate(
      { businessId: business.id, enabled, maxBranches: maxNumber },
      {
        onSuccess: () =>
          toast({
            title: enabled
              ? `Branches on: up to ${maxNumber} open`
              : 'Branches off: no more can be added',
            tone: 'success',
          }),
      },
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-ink-muted">
        {business.openBranchCount} open {business.openBranchCount === 1 ? 'branch' : 'branches'},
        the main one included.{' '}
        {business.branchesEnabled
          ? `Up to ${business.maxBranches} may be open.`
          : 'More branches are switched off.'}
      </p>
      <ErrorBanner error={save.error} />
      <CheckboxField
        label="Allow more than one branch"
        description="The owner can then add branches, each with its own stock and sales."
        checked={enabled}
        onChange={setEnabled}
      />
      <TextField
        label="Most open branches"
        inputMode="numeric"
        autoComplete="off"
        value={max}
        onChange={(event) => setMax(event.target.value)}
        hint={
          maxNumber < business.openBranchCount
            ? `${business.openBranchCount} are open now. None will be closed, but no more can open until fewer than ${maxNumber} are.`
            : 'Counts the main branch. Closed branches don’t count.'
        }
        error={showErrors ? maxError : undefined}
      />
      <div>
        <Button
          onClick={submit}
          loading={save.isPending}
          loadingLabel="Saving…"
          disabled={!online || !changed}
        >
          Save branch settings
        </Button>
      </div>
    </div>
  )
}
