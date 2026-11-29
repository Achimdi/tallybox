import { CirclePlus, Store } from 'lucide-react'
import { Banner } from '@/components/Banner'
import { BackLink } from '@/components/BackLink'
import { ButtonLink } from '@/components/Button'
import { ListGroup, ListItem } from '@/components/ListItem'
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

  let body
  if (branches.isPending || settings.isPending) {
    body = <SkeletonList rows={3} label="Loading branches" />
  } else if (branches.isError || settings.isError) {
    body = (
      <div className="rounded-card border border-line bg-surface-raised">
        <ErrorState
          error={branches.error ?? settings.error}
          onRetry={() => void Promise.all([branches.refetch(), settings.refetch()])}
        />
      </div>
    )
  } else {
    const limits = {
      enabled: settings.data.branchesEnabled,
      maxBranches: settings.data.maxBranches,
    }
    const open = branches.data.filter((branch) => branch.active).length
    const verdict = canOpenBranch(limits, branches.data, { adding: true })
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
        <ListGroup>
          {branches.data.map((branch) => (
            <ListItem
              key={branch.id}
              to={`/owner/branches/${branch.id}`}
              leading={<Store aria-hidden="true" className="size-5" />}
              title={branch.name}
              subtitle={
                <span className="flex flex-col gap-1">
                  <span>
                    {[branch.code, branch.address, branch.phone].filter(Boolean).join(' · ')}
                  </span>
                  {branch.isDefault || !branch.active ? (
                    <span className="flex flex-wrap gap-1">
                      {branch.isDefault ? <StatusChip status="main_branch" /> : null}
                      {branch.active ? null : <StatusChip status="closed" />}
                    </span>
                  ) : null}
                </span>
              }
              wrap
            />
          ))}
        </ListGroup>
        {verdict === 'ok' ? (
          <ButtonLink
            to="/owner/branches/new"
            leadingIcon={<CirclePlus aria-hidden="true" className="size-5" />}
          >
            Add branch
          </ButtonLink>
        ) : null}
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <BackLink to="/owner/more" label="More" />
      <header className="flex flex-col gap-1">
        <h1 className="text-title-lg text-ink">Branches</h1>
        <p className="text-body text-ink-muted">
          Each branch has its own stock and sales. Items and prices are the same everywhere.
        </p>
      </header>
      {body}
    </div>
  )
}
