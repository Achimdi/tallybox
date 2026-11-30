import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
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
  remove: () => Promise<void>
  busy: boolean
}

/**
 * For something archived that was added by mistake: deletes it for good,
 * after asking. The server refuses anything ever sold, and says why.
 */
export function DeleteForGood({ kind, name, home, remove, busy }: DeleteForGoodProps) {
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const [asking, setAsking] = useState(false)

  const confirm = async () => {
    try {
      await remove()
      setAsking(false)
      toast({ title: `${name} deleted`, tone: 'success' })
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
        Added by mistake? Delete it with its stock and stock history. An {kind} that was ever sold
        can&apos;t be deleted: it stays archived, so its sales stay in your records.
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
        description={`It disappears from your ${kind === 'item' ? 'items' : 'supplies'}, with its stock and stock history. This can't be undone.`}
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onConfirm={() => void confirm()}
      />
    </section>
  )
}
