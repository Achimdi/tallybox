import type { ReactNode } from 'react'
import { Navigate, Outlet } from 'react-router'
import type { Action } from '@/domain/permissions'
import { useCan, usesManageArea } from '@/features/auth/permissions'
import { TallyLoader } from '@/components/brand/TallyLoader'
import { useSession, type BlockedNotice, type Role } from '@/features/auth/session'
import { NotFoundPage } from './pages/NotFoundPage'
import { PermissionDeniedPage } from './pages/PermissionDeniedPage'
import { homePathFor } from './paths'

/**
 * Route guards decide which SCREENS a role can open. They are a convenience,
 * not security: the database decides which DATA anyone can read,
 * and server functions decide who can change anything.
 */

/** Where someone goes after being signed out because of a block. */
export function blockedPath(notice: BlockedNotice): string {
  return notice.reason === 'access_ended' ? '/access-ended' : '/suspended'
}

interface RequireRoleProps {
  allow: readonly Role[]
  /**
   * Hidden areas (the developer portal) answer with the ordinary "page not
   * found" screen for everyone else, so the URL gives nothing away.
   */
  hidden?: boolean
}

export function RequireRole({ allow, hidden = false }: RequireRoleProps) {
  const { session, blocked } = useSession()

  if (session.status === 'loading') return <TallyLoader fullPage />

  if (session.status === 'signed_out') {
    if (hidden) return <NotFoundPage />
    return <Navigate to={blocked ? blockedPath(blocked) : '/'} replace />
  }

  if (!allow.includes(session.user.role)) {
    return hidden ? <NotFoundPage /> : <PermissionDeniedPage />
  }

  return <Outlet />
}

/**
 * The owner's screens: owners, and the staff who use them (managers,
 * inventory staff, viewers). Anyone else is told they have no access.
 */
export function RequireManageArea() {
  const { session, blocked } = useSession()
  if (session.status === 'loading') return <TallyLoader fullPage />
  if (session.status === 'signed_out') {
    return <Navigate to={blocked ? blockedPath(blocked) : '/'} replace />
  }
  if (!usesManageArea(session.user)) return <PermissionDeniedPage />
  return <Outlet />
}

/** The staff screens are for sales staff; anyone else goes to their own home. */
export function RequireSalesArea() {
  const { session, blocked } = useSession()
  if (session.status === 'loading') return <TallyLoader fullPage />
  if (session.status === 'signed_out') {
    return <Navigate to={blocked ? blockedPath(blocked) : '/'} replace />
  }
  if (session.user.role !== 'staff') return <PermissionDeniedPage />
  if (usesManageArea(session.user)) return <Navigate to={homePathFor(session.user)} replace />
  return <Outlet />
}

/** One screen that needs a permission (or the owner): a friendly "no access" page otherwise. */
export function Allow({ action, children }: { action: Action | 'owner'; children: ReactNode }) {
  const can = useCan()
  return can(action) ? children : <PermissionDeniedPage />
}

/** Welcome, login and registration: signed-in people are sent to their own home. */
export function PublicOnly() {
  const { session, blocked } = useSession()

  if (session.status === 'loading') return <TallyLoader fullPage />
  if (session.status === 'signed_in') {
    return <Navigate to={homePathFor(session.user)} replace />
  }
  if (blocked) return <Navigate to={blockedPath(blocked)} replace />
  return <Outlet />
}
