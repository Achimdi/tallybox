import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import type { DeleteOutcome } from '@/api/types'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { useToast } from '@/components/toast-context'
import { userMessage } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'

interface DeleteForGoodProps {
  /** "item" or "supply", in the wording. */
  kind: 'item' | 'supply'
  name: string
  /** Where to go once it is gone. */
  home: string
  remove: () => Promise<{ outcome: DeleteOutcome }>
  busy: boolean
}

/**
 * Deletes something archived, after asking. One never sold goes completely;
 * one that was sold leaves every list but its past sales stay on the books.
 */
export function DeleteForGood({ kind, name, home, remove, busy }: DeleteForGoodProps) {
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const [asking, setAsking] = useState(false)
  const list = kind === 'item' ? 'items' : 'supplies'
  const sold = kind === 'item' ? 'sold' : 'used in a sale'

  const confirm = async () => {
    try {
      const { outcome } = await remove()
      setAsking(false)
      toast({
        title: `${name} deleted`,
        description:
          outcome === 'removed' ? 'Its past sales stay in your records and reports.' : undefined,
        tone: 'success',
      })
      await navigate(home, { replace: true })
    } catch (thrown) {
      setAsking(false)
      const message = userMessage(thrown)
      toast({ title: message.title, description: message.description, tone: 'error' })
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface-raised p-5 shadow-soft">
      <h2 className="text-title text-ink">Delete for good</h2>
      <p className="text-body text-ink-muted">
        No longer needed, or added by mistake? Delete it from your {list}. If it was ever {sold},
        its past sales, receipts and reports stay as they are, and any stock left is counted down to
        0.
      </p>
      <div>
        <Button
          variant="danger"
          onClick={() => setAsking(true)}
          disabled={!online}
          leadingIcon={<Trash2 aria-hidden="true" className="size-5" />}
        >
          Delete {kind}
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Delete ${name} for good?`}
        description={`It disappears from your ${list} and can't be brought back. Past sales stay in your records.`}
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onConfirm={() => void confirm()}
      />
    </section>
  )
}
