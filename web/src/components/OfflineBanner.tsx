import { WifiOff } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useOnlineStatus } from '@/lib/useOnlineStatus'

/**
 * While offline, this banner says so. Selling carries on (sales are kept on
 * the phone and sent later); screens disable everything else that needs the
 * server. It stays at the top of the window, and shares its height as
 * `--tb-sticky-top` so the top bar and the side navigation sit below it.
 */
export function OfflineBanner() {
  const online = useOnlineStatus()
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = box.current
    const root = document.documentElement
    if (!element || typeof ResizeObserver === 'undefined') return
    const share = () => root.style.setProperty('--tb-sticky-top', `${element.offsetHeight}px`)
    share()
    const observer = new ResizeObserver(share)
    observer.observe(element)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--tb-sticky-top')
    }
  }, [])

  return (
    // The live region is always in the page so the change is announced.
    <div ref={box} role="status" aria-live="polite" className="no-print sticky top-0 z-40">
      {online ? null : (
        <div className="flex items-center justify-center gap-2 bg-grey-900 px-4 py-2.5 text-label text-white">
          <WifiOff aria-hidden="true" className="icon-sm shrink-0" />
          <span>
            You&apos;re offline. You can keep selling: sales are kept on this phone and sent when
            you reconnect. Other changes wait until then.
          </span>
        </div>
      )}
    </div>
  )
}
