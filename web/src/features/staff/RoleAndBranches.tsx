import { useState } from 'react'
import type { Branch, StaffMember } from '@/api/types'
import { ErrorBanner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { CheckboxField } from '@/components/CheckboxField'
import { RadioCards } from '@/components/RadioCards'
import { useToast } from '@/components/toast-context'
import { STAFF_ROLES, type StaffRole } from '@/domain/permissions'
import { branchLabel } from '@/features/branches/BranchPicker'
import type { AppError } from '@/lib/errors'
import { toAppError } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useSetStaffBranches, useSetStaffRole } from './api'

interface FieldsProps {
  staffRole: StaffRole
  onStaffRole: (role: StaffRole) => void
  branchIds: readonly string[]
  onBranchIds: (ids: string[]) => void
  /** Every branch of the business; closed ones show only if the person still works there. */
  branches: readonly Branch[]
  showErrors: boolean
}

/** A person's role, and (in a business with several branches) where they work. */
export function RoleAndBranchesFields({
  staffRole,
  onStaffRole,
  branchIds,
  onBranchIds,
  branches,
  showErrors,
}: FieldsProps) {
  const choosable = branches.filter((branch) => branch.active || branchIds.includes(branch.id))
  const toggle = (branchId: string, on: boolean) =>
    onBranchIds(on ? [...branchIds, branchId] : branchIds.filter((id) => id !== branchId))

  return (
    <div className="flex flex-col gap-4">
      <RadioCards
        legend="Role"
        description="The same at every branch they work at."
        value={staffRole}
        options={STAFF_ROLES}
        onChange={onStaffRole}
      />
      {choosable.length > 1 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-label text-ink">Works at</legend>
          {choosable.map((branch) => (
            <CheckboxField
              key={branch.id}
              label={branchLabel(branch)}
              checked={branchIds.includes(branch.id)}
              onChange={(on) => toggle(branch.id, on)}
            />
          ))}
          {showErrors && branchIds.length === 0 ? (
            <p role="alert" className="text-label font-medium text-error-strong">
              Choose at least one branch.
            </p>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  )
}

/** The owner changes a staff member's role and branches. */
export function RoleAndBranchesEditor({
  member,
  branches,
}: {
  member: StaffMember
  branches: readonly Branch[]
}) {
  const online = useOnlineStatus()
  const toast = useToast()
  const setRole = useSetStaffRole()
  const setBranches = useSetStaffBranches()
  const [staffRole, setStaffRole] = useState<StaffRole>(member.staffRole)
  const [branchIds, setBranchIds] = useState<string[]>(member.branchIds)
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState<AppError | null>(null)

  const sameBranches =
    branchIds.length === member.branchIds.length &&
    branchIds.every((id) => member.branchIds.includes(id))
  const changed = staffRole !== member.staffRole || !sameBranches
  const busy = setRole.isPending || setBranches.isPending

  const save = async () => {
    setShowErrors(true)
    setError(null)
    if (branchIds.length === 0) return
    try {
      if (staffRole !== member.staffRole) {
        await setRole.mutateAsync({ staffId: member.id, staffRole })
      }
      if (!sameBranches) await setBranches.mutateAsync({ staffId: member.id, branchIds })
      toast({ title: `${member.displayName}'s role and branches saved`, tone: 'success' })
    } catch (thrown) {
      setError(toAppError(thrown))
    }
  }

  return (
    <section
      aria-labelledby="role-title"
      className="flex flex-col gap-4 rounded-card border border-line bg-surface-raised p-5 shadow-soft"
    >
      <h2 id="role-title" className="text-title text-ink">
        Role and branches
      </h2>
      <ErrorBanner error={error} />
      <RoleAndBranchesFields
        staffRole={staffRole}
        onStaffRole={setStaffRole}
        branchIds={branchIds}
        onBranchIds={setBranchIds}
        branches={branches}
        showErrors={showErrors}
      />
      <div>
        <Button
          onClick={() => void save()}
          loading={busy}
          loadingLabel="Saving…"
          disabled={!online || !changed}
        >
          Save role and branches
        </Button>
      </div>
    </section>
  )
}
