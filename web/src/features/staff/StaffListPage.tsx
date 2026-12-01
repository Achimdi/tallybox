import { UserPlus } from 'lucide-react'
import type { StaffMember } from '@/api/types'
import { ButtonLink } from '@/components/Button'
import { DataTable } from '@/components/DataTable'
import { ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { staffRoleLabel } from '@/domain/permissions'
import { useCan } from '@/features/auth/permissions'
import { useBranches } from '@/features/branches/api'
import { useSessionUser } from '@/features/auth/session'
import { formatDateTime } from '@/lib/dates'
import { useStaffList } from './api'

/** The owner's staff accounts, with who is turned off and when each last signed in. */
export default function StaffListPage() {
  const user = useSessionUser()
  const timezone = user.timezone ?? 'UTC'
  const owner = useCan()('owner')
  const staff = useStaffList()
  const branches = useBranches()
  const multi = (branches.data?.length ?? 0) > 1
  const branchNames = (ids: readonly string[]) =>
    ids
      .map((id) => branches.data?.find((branch) => branch.id === id)?.name)
      .filter(Boolean)
      .join(', ')

  const lastSignIn = (member: StaffMember) =>
    member.lastLoginAt
      ? `Last signed in ${formatDateTime(new Date(member.lastLoginAt), timezone)}`
      : 'Never signed in'
  const username = (member: StaffMember) =>
    member.id === user.id ? `${member.username} (you)` : member.username
  const status = (member: StaffMember) =>
    member.active ? (
      <StatusChip status="active" />
    ) : (
      <StatusChip status="suspended" label="Turned off" />
    )

  let body
  if (staff.isPending) {
    body = <SkeletonList rows={3} label="Loading staff" />
  } else if (staff.isError) {
    body = (
      <Panel>
        <ErrorState error={staff.error} onRetry={() => void staff.refetch()} />
      </Panel>
    )
  } else if (staff.data.length === 0) {
    body = (
      <Panel>
        <EmptyState
          title="No staff accounts yet"
          description="Create one for each person who takes orders. They sign in with your business code and their own username."
          action={
            owner ? <ButtonLink to="/owner/staff/new">Create staff account</ButtonLink> : undefined
          }
        />
      </Panel>
    )
  } else {
    body = (
      <DataTable
        caption="Staff"
        rows={staff.data}
        rowKey={(member) => member.id}
        rowHref={(member) => `/owner/staff/${member.id}`}
        columns={[
          { key: 'name', header: 'Name', cell: (member) => member.displayName },
          {
            key: 'username',
            header: 'Username',
            className: 'text-ink-muted',
            cell: username,
          },
          {
            key: 'role',
            header: 'Role',
            className: 'whitespace-nowrap',
            cell: (member) => staffRoleLabel(member.staffRole),
          },
          ...(multi
            ? [
                {
                  key: 'branches',
                  header: 'Works at',
                  from: 'lg' as const,
                  className: 'text-ink-muted',
                  cell: (member: StaffMember) => branchNames(member.branchIds) || '—',
                },
              ]
            : []),
          {
            key: 'signed-in',
            header: 'Last signed in',
            from: 'xl' as const,
            className: 'text-ink-muted',
            cell: (member: StaffMember) =>
              member.lastLoginAt ? formatDateTime(new Date(member.lastLoginAt), timezone) : 'Never',
          },
          { key: 'status', header: 'Status', cell: status },
        ]}
        mobileRow={(member) => (
          <ListItem
            to={`/owner/staff/${member.id}`}
            title={member.displayName}
            subtitle={[
              username(member),
              staffRoleLabel(member.staffRole),
              multi ? branchNames(member.branchIds) : null,
              lastSignIn(member),
            ]
              .filter(Boolean)
              .join(' · ')}
            wrap
            trailing={status(member)}
          />
        )}
      />
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 desk:gap-4">
      <PageHeader
        back={{ to: '/owner/more', label: 'More' }}
        title="Staff"
        subtitle={
          <>
            Business code: <span className="font-semibold text-ink">{user.businessCode}</span>
          </>
        }
        actions={
          owner && staff.data && staff.data.length > 0 ? (
            <ButtonLink
              to="/owner/staff/new"
              leadingIcon={<UserPlus aria-hidden="true" className="icon" />}
            >
              Add staff
            </ButtonLink>
          ) : null
        }
      />
      {body}
    </div>
  )
}
