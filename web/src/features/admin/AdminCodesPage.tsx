import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { AdminActivationCode } from '@/api/types'
import { Button, ButtonLink } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { DataTable } from '@/components/DataTable'
import { FilterChips } from '@/components/FilterChips'
import { ListItem } from '@/components/ListItem'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { StatusChip } from '@/components/StatusChip'
import { useToast } from '@/components/toast-context'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { accessLengthLabel, formatDay } from './access'
import { useAdminActivationCodes, useRevokeActivationCode } from './api'

type Filter = 'all' | AdminActivationCode['status']

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unused', label: 'Unused' },
  { value: 'used', label: 'Used' },
  { value: 'expired', label: 'Expired' },
  { value: 'revoked', label: 'Revoked' },
]

/** What happened to the code, or until when it can be used. */
function codeState(code: AdminActivationCode): string | null {
  if (code.status === 'used') {
    return code.usedByBusinessName
      ? `Used by ${code.usedByBusinessName}${code.usedAt ? ` on ${formatDay(code.usedAt)}` : ''}`
      : 'Used'
  }
  if (code.status === 'expired') return `Expired ${formatDay(code.redeemBy)}`
  if (code.status === 'unused') return `Redeem by ${formatDay(code.redeemBy)}`
  return null
}

function codeSubtitle(code: AdminActivationCode): string {
  return [code.note, codeState(code), `Access: ${accessLengthLabel(code.accessDays)}`]
    .filter(Boolean)
    .join(' · ')
}

/** Developer portal: every activation code and its status. */
export default function AdminCodesPage() {
  const toast = useToast()
  const online = useOnlineStatus()
  const codes = useAdminActivationCodes()
  const revoke = useRevokeActivationCode()
  const [filter, setFilter] = useState<Filter>('all')
  const [toRevoke, setToRevoke] = useState<AdminActivationCode | null>(null)

  const options = FILTERS.map((option) => ({
    ...option,
    ...(codes.data
      ? {
          count:
            option.value === 'all'
              ? codes.data.length
              : codes.data.filter((code) => code.status === option.value).length,
        }
      : {}),
  }))
  const shown = (codes.data ?? []).filter((code) => filter === 'all' || code.status === filter)

  const confirmRevoke = () => {
    if (!toRevoke) return
    revoke.mutate(toRevoke.id, {
      onSuccess: () => toast({ title: 'Code revoked', tone: 'success' }),
      onError: () =>
        toast({
          title: "Couldn't revoke that code",
          description: 'It may have just been used. The list has been refreshed.',
          tone: 'error',
        }),
      onSettled: () => setToRevoke(null),
    })
  }

  const revokeButton = (code: AdminActivationCode) =>
    code.status === 'unused' ? (
      <Button variant="ghost" size="sm" onClick={() => setToRevoke(code)} disabled={!online}>
        Revoke
      </Button>
    ) : null

  return (
    <div className="flex flex-col gap-5 desk:gap-4">
      <PageHeader
        title="Activation codes"
        actions={
          <ButtonLink
            to="/admin/codes/new"
            leadingIcon={<Plus aria-hidden="true" className="icon" />}
          >
            Generate code
          </ButtonLink>
        }
      />

      <FilterChips label="Filter codes" options={options} value={filter} onChange={setFilter} />

      {codes.isPending ? (
        <SkeletonList rows={4} label="Loading codes" />
      ) : codes.isError ? (
        <Panel>
          <ErrorState error={codes.error} onRetry={() => void codes.refetch()} />
        </Panel>
      ) : codes.data.length === 0 ? (
        <Panel>
          <EmptyState
            title="No codes yet"
            description="Generate one for each new business."
            action={<ButtonLink to="/admin/codes/new">Generate code</ButtonLink>}
          />
        </Panel>
      ) : shown.length === 0 ? (
        <Panel>
          <EmptyState
            title="No codes match"
            action={
              <Button variant="secondary" onClick={() => setFilter('all')}>
                Show all codes
              </Button>
            }
          />
        </Panel>
      ) : (
        <DataTable
          caption="Activation codes"
          rows={shown}
          rowKey={(code) => code.id}
          columns={[
            {
              key: 'owner',
              header: 'Owner email',
              className: 'font-medium break-all text-ink',
              cell: (code) => code.ownerEmail,
            },
            {
              key: 'note',
              header: 'Note',
              from: 'lg',
              className: 'text-ink-muted',
              cell: (code) => code.note ?? '—',
            },
            {
              key: 'state',
              header: 'Details',
              className: 'text-ink-muted',
              cell: (code) => codeState(code) ?? '—',
            },
            {
              key: 'access',
              header: 'Access',
              from: 'lg',
              className: 'whitespace-nowrap text-ink-muted',
              cell: (code) => accessLengthLabel(code.accessDays),
            },
            {
              key: 'status',
              header: 'Status',
              cell: (code) => <StatusChip status={code.status} />,
            },
            {
              key: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right',
              cell: revokeButton,
            },
          ]}
          mobileRow={(code) => (
            <ListItem
              wrap
              title={code.ownerEmail}
              subtitle={codeSubtitle(code)}
              trailing={
                <>
                  <StatusChip status={code.status} />
                  {revokeButton(code)}
                </>
              }
            />
          )}
        />
      )}

      <ConfirmDialog
        open={toRevoke !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setToRevoke(null)
        }}
        title="Revoke this code?"
        description={`The code for ${toRevoke?.ownerEmail ?? 'this owner'} will stop working. You can generate a new one at any time.`}
        confirmLabel="Revoke code"
        tone="danger"
        loading={revoke.isPending}
        onConfirm={confirmRevoke}
      />
    </div>
  )
}
