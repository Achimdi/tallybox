import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'
import { useApi } from '@/api/context'
import { useSessionUser } from '@/features/auth/session'
import { toAppError, type AppErrorCode } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { markFailed, markSent, readOffline, useOfflineState } from './offlineStore'

/** How often to try again while sales are waiting and the phone is online. */
const RETRY_MS = 30_000

/**
 * Refusals that trying again won't fix. Anything else (no connection, a server
 * hiccup, an expired sign-in, a business suspended for now) waits for the next
 * try, so a paid sale is never thrown away by accident.
 */
const PERMANENT: readonly AppErrorCode[] = [
  'validation',
  'permission_denied',
  'not_found',
  'item_unavailable',
  'payment_not_confirmed',
]

export const PERMANENT_PROBLEM =
  "Tallybox couldn't record this sale: an item may have been removed, or it is too old. Show the owner its receipt."

const SEND_NOW = 'tb:offline-send-now'

/**
 * Whether the site itself answers: a small file the service worker never
 * serves from its cache. For the demo, which has no server call that could
 * fail, this tells a real connection from the browser's flag.
 */
async function siteAnswers(): Promise<boolean> {
  try {
    const response = await fetch(`/version.json?ping=${Date.now()}`, { cache: 'no-store' })
    return response.ok
  } catch {
    return false
  }
}

/** Asks the sending loop to try straight away (the "Send now" button). */
export function requestSend(): void {
  window.dispatchEvent(new Event(SEND_NOW))
}

/**
 * Sends this phone's offline sales once it is online: on start, when the
 * browser says the connection is back, when the app comes back into view,
 * every 30 seconds while any are waiting, and on request. One at a time,
 * oldest first, each removed only once the server has recorded it.
 *
 * The browser's online/offline flag can be wrong, or never announce the
 * connection coming back, so the regular tries don't wait for it: with no
 * connection a try simply fails and the sale waits. Renders nothing.
 */
export function OfflineSync() {
  const user = useSessionUser()
  const api = useApi()
  const online = useOnlineStatus()
  const queryClient = useQueryClient()
  const offline = useOfflineState(user.id)
  const waiting = offline.pending.filter((sale) => sale.status === 'waiting').length
  const running = useRef(false)

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    // The demo has no server call that could fail, so it checks the site answers.
    if (api.source === 'mock' && !navigator.onLine && !(await siteAnswers())) {
      running.current = false
      return
    }
    let sent = 0
    try {
      for (;;) {
        const next = readOffline(user.id).pending.find((sale) => sale.status === 'waiting')
        if (!next) break
        try {
          const order = await api.orders.createOffline(next.input)
          markSent(user.id, next.input.clientOrderId, {
            orderId: order.id,
            orderNumber: order.orderNumber,
          })
          sent += 1
          // A cart resumed from a hold: the hold is done with.
          if (next.heldOrderId) await api.held.discard(next.heldOrderId).catch(() => undefined)
        } catch (thrown) {
          const error = toAppError(thrown)
          if (PERMANENT.includes(error.code)) {
            logger.warn('offline_sale_refused', { code: error.code })
            markFailed(user.id, next.input.clientOrderId, PERMANENT_PROBLEM)
            continue
          }
          logger.info('offline_sale_not_sent_yet', { code: error.code })
          break
        }
      }
    } finally {
      running.current = false
      if (sent > 0) {
        await Promise.all(
          ['items', 'supplies', 'orders', 'stock', 'dashboard', 'reports'].map((key) =>
            queryClient.invalidateQueries({ queryKey: [key] }),
          ),
        )
      }
    }
  }, [api, queryClient, user.id])

  useEffect(() => {
    if (online && waiting > 0) void run()
  }, [online, waiting, run])

  useEffect(() => {
    if (waiting === 0) return
    const timer = window.setInterval(() => void run(), RETRY_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void run()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [waiting, run])

  useEffect(() => {
    const onRequest = () => void run()
    window.addEventListener(SEND_NOW, onRequest)
    return () => window.removeEventListener(SEND_NOW, onRequest)
  }, [run])

  return null
}
