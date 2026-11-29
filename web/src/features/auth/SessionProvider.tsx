import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApi } from '@/api/context'
import type { BlockedNotice, SessionResult, SessionUser } from '@/api/types'
import { AppError, toAppError, type AppErrorCode } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { readStored, removeStored, writeStored } from '@/lib/storage'
import {
  SessionContext,
  type SessionContextValue,
  type SessionState,
  type SignInInput,
} from './session'

/**
 * Holds who is signed in, and keeps that honest.
 *
 * The data layer is asked who the person is on start, after sign-in, whenever
 * the tab regains focus and when the network comes back. If the business was
 * suspended, its access ended, or the account was turned off in the meantime,
 * the person is signed out and sent to the right screen.
 *
 * This decides which SCREENS show. It is not security: the database refuses
 * the data regardless of what the browser thinks.
 *
 * Offline selling: the person last signed in on this phone is remembered. If
 * the app starts with no connection, it carries on as them (their sign-in is
 * still on the phone) so they can keep selling, and checks properly once the
 * connection is back. Signing out, or being blocked, forgets them.
 */

const LAST_USER_KEY = 'tb.session.user'

function rememberUser(user: SessionUser | null) {
  if (user) writeStored('local', LAST_USER_KEY, JSON.stringify(user))
  else removeStored('local', LAST_USER_KEY)
}

function rememberedUser(): SessionUser | null {
  const raw = readStored('local', LAST_USER_KEY)
  if (!raw) return null
  try {
    const user = JSON.parse(raw) as SessionUser
    if (typeof user.id !== 'string' || typeof user.role !== 'string') return null
    // Remembered before staff roles: staff were sales staff.
    return { ...user, staffRole: user.staffRole ?? (user.role === 'staff' ? 'sales' : null) }
  } catch {
    return null
  }
}

/** Do not re-ask more often than this on focus changes. */
const RECHECK_MIN_GAP_MS = 5000

const BLOCKED_ERROR: Record<BlockedNotice['reason'], AppErrorCode> = {
  suspended: 'business_suspended',
  access_ended: 'access_ended',
  disabled: 'account_disabled',
  no_profile: 'permission_denied',
}

interface SessionProviderProps {
  children: ReactNode
  /** For tests: start in a given state and skip the first check. */
  initial?: SessionState
  /** For tests: start with a blocked notice. */
  initialBlocked?: BlockedNotice
}

export function SessionProvider({ children, initial, initialBlocked }: SessionProviderProps) {
  const api = useApi()
  const queryClient = useQueryClient()
  const [session, setSession] = useState<SessionState>(() => initial ?? { status: 'loading' })
  const [blocked, setBlocked] = useState<BlockedNotice | null>(initialBlocked ?? null)
  const busy = useRef(false)
  const lastCheck = useRef(0)

  const apply = useCallback((result: SessionResult | null) => {
    if (result === null) {
      rememberUser(null)
      setSession({ status: 'signed_out' })
    } else if (result.kind === 'blocked') {
      rememberUser(null)
      setBlocked(result.notice)
      setSession({ status: 'signed_out' })
    } else {
      rememberUser(result.user)
      setSession({ status: 'signed_in', user: result.user })
    }
  }, [])

  /** Asks again who this is. Safe to call often. */
  const recheck = useCallback(
    async (force: boolean) => {
      if (busy.current) return
      const now = Date.now()
      if (!force && now - lastCheck.current < RECHECK_MIN_GAP_MS) return
      lastCheck.current = now
      try {
        apply(await api.auth.getSession())
      } catch (error) {
        const appError = toAppError(error)
        logger.warn('session_check_failed', { code: appError.code })
        // Offline or a hiccup: keep whoever was signed in as they were. On a
        // cold start with no connection, carry on as the person last signed in
        // here (so they can keep selling); otherwise show the welcome screen.
        const offlineUser = appError.code === 'offline' ? rememberedUser() : null
        setSession((current) => {
          if (current.status !== 'loading') return current
          return offlineUser ? { status: 'signed_in', user: offlineUser } : { status: 'signed_out' }
        })
      }
    },
    [api, apply],
  )

  useEffect(() => {
    // The first check, deferred a tick so it never updates state during render
    // (and runs once, even when React mounts effects twice in development).
    const firstCheck =
      initial === undefined ? window.setTimeout(() => void recheck(true), 0) : undefined

    const onVisible = () => {
      if (document.visibilityState === 'visible') void recheck(false)
    }
    const onOnline = () => void recheck(true)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      window.clearTimeout(firstCheck)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [initial, recheck])

  const signIn = useCallback(
    async (input: SignInInput) => {
      busy.current = true
      try {
        const result = await api.auth.signIn(input)
        lastCheck.current = Date.now()
        // Nothing read for the previous person may show for the next one.
        queryClient.clear()
        apply(result)
        if (result.kind === 'blocked') throw new AppError(BLOCKED_ERROR[result.notice.reason])
        setBlocked(null)
      } finally {
        busy.current = false
      }
    },
    [api, apply, queryClient],
  )

  const signOut = useCallback(() => {
    rememberUser(null)
    setSession({ status: 'signed_out' })
    queryClient.clear()
    void api.auth.signOut().catch(() => undefined)
  }, [api, queryClient])

  const clearBlocked = useCallback(() => setBlocked(null), [])

  const refresh = useCallback(() => recheck(true), [recheck])

  const value = useMemo<SessionContextValue>(
    () => ({ session, blocked, clearBlocked, signIn, signOut, refresh }),
    [session, blocked, clearBlocked, signIn, signOut, refresh],
  )

  return <SessionContext value={value}>{children}</SessionContext>
}
