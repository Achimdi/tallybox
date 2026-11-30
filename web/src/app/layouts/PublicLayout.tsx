import { Link, Outlet } from 'react-router'
import { Logo } from '@/components/brand/Logo'
import { APP_VERSION } from '@/lib/version'
import { PageTransition } from './PageTransition'

/**
 * Login, registration, password reset and the locked-business pages: the
 * Tallybox logo, then one centred column (a white panel from tablet size up).
 */
export function PublicLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-[30rem] items-center px-4 pt-5 sm:pt-10">
        <Link to="/" aria-label="Tallybox home" className="rounded-control">
          <Logo size="sm" />
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-[30rem] flex-1 flex-col px-4 pt-4 pb-8 sm:pt-6">
        <div className="sm:rounded-card sm:border sm:border-line sm:bg-surface-raised sm:px-8 sm:py-6">
          <PageTransition>
            <Outlet />
          </PageTransition>
        </div>
      </main>
      <footer className="px-4 py-4 pb-safe text-center text-caption text-ink-muted tabular-nums">
        Tallybox v{APP_VERSION}
      </footer>
    </div>
  )
}
