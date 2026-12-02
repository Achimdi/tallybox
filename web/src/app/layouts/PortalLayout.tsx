import { LogOut } from 'lucide-react'
import { useState } from 'react'
import { Outlet } from 'react-router'
import { AccountMenu } from '@/components/AccountMenu'
import { BottomNav, SideRail, type NavGroup } from '@/components/AppNav'
import { Logo, LogoSymbol } from '@/components/brand/Logo'
import { Sidebar } from '@/components/Sidebar'
import { staffRoleLabel } from '@/domain/permissions'
import { useSession, type SessionUser } from '@/features/auth/session'
import { useBranches } from '@/features/branches/api'
import { useBusinessSettings } from '@/features/business/api'
import { useShowTransfers } from '@/features/transfers/api'
import { OfflineSync } from '@/features/offline/OfflineSync'
import { PendingSalesNotice } from '@/features/offline/PendingSales'
import { useGuardedSignOut } from '@/features/offline/useGuardedSignOut'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/dates'
import { DESKTOP_SCREEN, useMediaQuery } from '@/lib/useMediaQuery'
import { homePathFor, portalNavFor, profilePathFor, sidebarNavFor, type Portal } from '../paths'
import { PageTransition } from './PageTransition'

const PORTAL_TITLE: Record<Portal, string> = {
  staff: 'Staff',
  owner: 'Owner',
  admin: 'Tallybox admin',
}

/** The page column: fluid, up to 1440px, with the same edges as the top bar. */
const CONTAINER = 'mx-auto w-full max-w-[90rem] px-4 md:px-6 desk:px-8'

const SIDEBAR_KEY = 'tb.sidebar'

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === 'collapsed'
  } catch {
    return false
  }
}

interface PortalLayoutProps {
  portal: Portal
}

/**
 * The signed-in shell. Phone: top bar and bottom navigation. Tablet: an icon
 * rail. Desktop: a sidebar with every screen in groups, collapsible to icons.
 */
export function PortalLayout({ portal }: PortalLayoutProps) {
  const { session } = useSession()
  const { signOut, dialog: signOutDialog } = useGuardedSignOut()
  const user = session.status === 'signed_in' ? session.user : null
  const items = portalNavFor(portal, user)
  const desktop = useMediaQuery(DESKTOP_SCREEN)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  // Shops sell offline; the developer area has nothing to send.
  const sells = portal !== 'admin' && session.status === 'signed_in'
  // Staff using the owner's screens are named by their role.
  const title =
    user?.role === 'staff' ? staffRoleLabel(user.staffRole ?? 'sales') : PORTAL_TITLE[portal]

  const toggleSidebar = () => {
    const next = !collapsed
    setCollapsed(next)
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'open')
    } catch {
      // Private windows may refuse storage; the choice then lasts until the page closes.
    }
  }

  const sidebarProps = {
    collapsed,
    onToggle: toggleSidebar,
    logo: <Logo size="sm" />,
    logoCollapsed: <LogoSymbol className="size-8" />,
    homeTo: user ? homePathFor(user) : '/',
  }

  return (
    <div className={cn('min-h-dvh md:pl-20', desktop && (collapsed ? 'lg:pl-16' : 'lg:pl-60'))}>
      <a
        href="#main"
        className="sr-only z-50 rounded-control bg-primary px-4 py-3 text-on-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      <SideRail items={items} header={<LogoSymbol className="size-10" />} />
      {desktop ? (
        portal === 'owner' ? (
          <OwnerSidebar user={user} {...sidebarProps} />
        ) : (
          <Sidebar
            groups={sidebarNavFor(portal, user, { showBranches: false })}
            {...sidebarProps}
          />
        )
      ) : null}

      <header className="no-print sticky top-(--tb-sticky-top) z-20 border-b border-line bg-surface-raised">
        <div className={cn(CONTAINER, 'flex h-14 items-center gap-3')}>
          <LogoSymbol className="size-8 md:hidden" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body leading-tight font-semibold text-ink">
              {user?.businessName ?? PORTAL_TITLE[portal]}
            </span>
            <span className="truncate text-caption text-ink-muted md:hidden">
              {user ? `${user.displayName} · ${title}` : title}
            </span>
          </div>
          <button
            type="button"
            onClick={signOut}
            aria-label="Sign out"
            className="flex size-12 items-center justify-center rounded-control text-ink-muted hover:bg-surface-sunken hover:text-ink md:hidden"
          >
            <LogOut aria-hidden="true" className="icon" />
          </button>
          {user ? (
            <div className="hidden md:block">
              <AccountMenu
                name={user.displayName}
                role={title}
                details={<AccessLine user={user} />}
                profileTo={profilePathFor(portal)}
                onSignOut={signOut}
              />
            </div>
          ) : null}
        </div>
      </header>
      {sells ? <PendingSalesNotice /> : null}
      {sells ? <OfflineSync /> : null}
      {signOutDialog}

      {/* Bottom padding keeps content clear of the phone navigation bar. */}
      <main id="main" className={cn(CONTAINER, 'pt-6 pb-28 md:pb-10')}>
        <PageTransition>
          <Outlet />
        </PageTransition>
      </main>

      <BottomNav items={items} />
    </div>
  )
}

type SidebarCommon = Omit<Parameters<typeof Sidebar>[0], 'groups'>

/**
 * The owner area's sidebar: Branches appear once they are on, and Transfers
 * once there are two open branches, as on the More screen.
 */
function OwnerSidebar({ user, ...props }: SidebarCommon & { user: SessionUser | null }) {
  const settings = useBusinessSettings()
  const branches = useBranches()
  const showBranches =
    user?.role === 'owner' &&
    (settings.data?.branchesEnabled === true || (branches.data?.length ?? 0) > 1)
  const showTransfers = useShowTransfers()
  const groups: readonly NavGroup[] = sidebarNavFor('owner', user, { showBranches, showTransfers })
  return <Sidebar groups={groups} {...props} />
}

/** For owners: when their Tallybox access ends, as the More screen shows. */
function AccessLine({ user }: { user: SessionUser }) {
  if (user.role !== 'owner') return null
  const ends = user.accessEndsAt ? new Date(user.accessEndsAt) : null
  return (
    <span className="pt-1 text-caption text-ink-muted">
      {ends ? `Access ends ${formatDate(ends, user.timezone ?? 'UTC')}` : 'Access has no end date'}
    </span>
  )
}
