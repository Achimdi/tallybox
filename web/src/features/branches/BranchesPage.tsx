import { CirclePlus, Store } from 'lucide-react'
import type { Branch } from '@/api/types'
import { Banner } from '@/components/Banner'
import { ButtonLink } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SkeletonList } from '@/components/Skeleton'
import { ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { canOpenBranch } from '@/domain/branches'
import { useBusinessSettings } from '@/features/business/api'
import { SUPPORT_EMAIL } from '@/lib/config'
import { useBranches } from './api'

/** The owner's branches: each one's status and contact details, and adding more. */
export default function BranchesPage() {
  const branches = useBranches()
  const settings = useBusinessSettings()

  const chips = (branch: Branch) =>
    branch.isDefault || !branch.active ? (
      <span className="flex flex-wrap gap-1">
        {branch.isDefault ? <StatusChip status="main_branch" /> : null}
        {branch.active ? null : <StatusChip status="closed" />}
      </span>
    ) : null
  let adding = false

  let body
  if (branches.isPending || settings.isPending) {
    body = <SkeletonList rows={3} label="Loading branches" />
  } else if (branches.isError || settings.isError) {
    body = (
      <Panel>
        <ErrorState
          error={branches.error ?? settings.error}
          onRetry={() => void Promise.all([branches.refetch(), settings.refetch()])}
        />
      </Panel>
    )
  } else {
    const limits = {
      enabled: settings.data.branchesEnabled,
      maxBranches: settings.data.maxBranches,
    }
    const open = branches.data.filter((branch) => branch.active).length
    const verdict = canOpenBranch(limits, branches.data, { adding: true })
    adding = verdict === 'ok'
    body = (
      <div className="flex flex-col gap-4">
        {verdict === 'branches_not_enabled' ? (
          <Banner
            tone="info"
            title="One branch for now"
            description={`To run more than one branch, ask Tallybox support to switch branches on for your business: ${SUPPORT_EMAIL}`}
          />
        ) : (
          <p className="text-body text-ink-muted" aria-live="polite">
            {open} of {limits.maxBranches} open {limits.maxBranches === 1 ? 'branch' : 'branches'}
            {verdict === 'branch_limit'
              ? `. To open more, ask Tallybox support for a higher limit: ${SUPPORT_EMAIL}`
              : ''}
          </p>
        )}
        <DataTable
          caption="Branches"
          rows={branches.data}
          rowKey={(branch) => branch.id}
          rowHref={(branch) => `/owner/branches/${branch.id}`}
          columns={[
            { key: 'name', header: 'Name', cell: (branch) => branch.name },
            {
              key: 'code',
              header: 'Short code',
              className: 'whitespace-nowrap text-ink-muted',
              cell: (branch) => branch.code,
            },
            {
              key: 'address',
              header: 'Address',
              from: 'lg',
              className: 'text-ink-muted',
              cell: (branch) => branch.address ?? '—',
            },
            {
              key: 'phone',
              header: 'Phone',
              from: 'lg',
              className: 'whitespace-nowrap text-ink-muted',
              cell: (branch) => branch.phone ?? '—',
            },
            {
              key: 'status',
              header: 'Status',
              cell: (branch) => chips(branch) ?? <StatusChip status="active" label="Open" />,
            },
          ]}
          mobileRow={(branch) => (
            <ListItem
              to={`/owner/branches/${branch.id}`}
              leading={<Store aria-hidden="true" className="icon" />}
              title={branch.name}
              subtitle={
                <span className="flex flex-col gap-1">
                  <span>
                    {[branch.code, branch.address, branch.phone].filter(Boolean).join(' · ')}
                  </span>
                  {chips(branch)}
                </span>
              }
              wrap
            />
          )}
        />
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 desk:gap-4">
      <PageHeader
        back={{ to: '/owner/more', label: 'More' }}
        title="Branches"
        subtitle="Each branch has its own stock and sales. Items and prices are the same everywhere."
        actions={
          adding ? (
            <ButtonLink
              to="/owner/branches/new"
              leadingIcon={<CirclePlus aria-hidden="true" className="icon" />}
            >
              Add branch
            </ButtonLink>
          ) : null
        }
      />
      {body}
    </div>
  )
}
