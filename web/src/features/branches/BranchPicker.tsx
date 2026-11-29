import type { Branch } from '@/api/types'
import { SelectField } from '@/components/SelectField'
import { useSessionUser } from '@/features/auth/session'
import { useBranchChoice } from './selection'

interface BranchPickerProps {
  /**
   * view:  reports, the dashboard and orders; owners also get "All branches".
   * stock: one branch's stock, closed branches included (owners only see those).
   * work:  where to sell, restock or count: open branches only.
   */
  mode: 'view' | 'stock' | 'work'
  label?: string
  hint?: string
  className?: string
}

export function branchLabel(branch: Branch): string {
  return `${branch.name}${branch.isDefault ? ' (main)' : ''}${branch.active ? '' : ' (closed)'}`
}

/**
 * The branch this person is looking at or working in. Changing it changes it
 * on every screen (it is remembered on this device). Shown only when there is
 * more than one branch to choose from.
 */
export function BranchPicker({ mode, label = 'Branch', hint, className }: BranchPickerProps) {
  const user = useSessionUser()
  const choice = useBranchChoice()
  const list = mode === 'work' ? choice.branches.filter((branch) => branch.active) : choice.branches
  if (!choice.multi || list.length < 2) return null

  const options = [
    ...(mode === 'view' && user.role === 'owner' ? [{ value: 'all', label: 'All branches' }] : []),
    ...list.map((branch) => ({ value: branch.id, label: branchLabel(branch) })),
  ]
  const value =
    mode === 'view'
      ? (choice.viewBranchId ?? 'all')
      : mode === 'stock'
        ? choice.stockBranchId
        : choice.workBranchId
  return (
    <SelectField
      label={label}
      hint={hint}
      options={options}
      value={value ?? ''}
      onChange={(event) => choice.choose(event.target.value === 'all' ? null : event.target.value)}
      className={className ?? 'w-full max-w-xs'}
    />
  )
}
