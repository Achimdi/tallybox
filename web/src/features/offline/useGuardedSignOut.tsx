import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { useSession } from '@/features/auth/session'
import { useOfflineState } from './offlineStore'

/**
 * Sign out, but ask first while this phone has sales made offline that are
 * not sent yet. They stay on the phone either way, and are sent the next time
 * the same person signs in here.
 */
export function useGuardedSignOut(): { signOut: () => void; dialog: ReactNode } {
  const { session, signOut } = useSession()
  const navigate = useNavigate()
  const userId = session.status === 'signed_in' ? session.user.id : ''
  const { pending } = useOfflineState(userId)
  const [asking, setAsking] = useState(false)

  const leave = () => {
    // Leave first: the hidden developer area answers "not found" once signed out.
    void navigate('/', { replace: true })
    signOut()
  }

  return {
    signOut: () => (pending.length > 0 ? setAsking(true) : leave()),
    dialog: (
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Sign out with sales not sent?"
        description={`${pending.length} ${pending.length === 1 ? 'sale' : 'sales'} made offline ${pending.length === 1 ? "hasn't" : "haven't"} reached Tallybox yet. ${pending.length === 1 ? 'It stays' : 'They stay'} on this phone and ${pending.length === 1 ? 'is' : 'are'} sent the next time you sign in here, online.`}
        confirmLabel="Sign out anyway"
        onConfirm={() => {
          setAsking(false)
          leave()
        }}
      />
    ),
  }
}
