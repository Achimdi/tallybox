import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import { cn } from '@/lib/cn'
import type { NavGroup, NavItem } from './AppNav'

interface SidebarProps {
  groups: readonly NavGroup[]
  /** Icons only, to give the page more room. */
  collapsed: boolean
  onToggle: () => void
  /** The logo, and a smaller one for the collapsed bar. */
  logo: ReactNode
  logoCollapsed: ReactNode
  /** Where the logo goes: this person's home screen. */
  homeTo: string
}

function SidebarLink({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'flex min-h-(--tb-control) items-center gap-3 rounded-control text-body transition-colors duration-150',
          collapsed ? 'justify-center px-0' : 'px-3',
          // The current page is shown by weight and a tinted background, not colour alone.
          isActive
            ? 'bg-primary-soft font-semibold text-primary-pressed'
            : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
        )
      }
    >
      <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" />
      <span className={cn('truncate', collapsed && 'sr-only')}>{item.label}</span>
    </NavLink>
  )
}

/**
 * Desktop navigation: every screen in labelled groups down the left side,
 * collapsible to icons. Tablets use the rail, phones the bottom bar.
 */
export function Sidebar({
  groups,
  collapsed,
  onToggle,
  logo,
  logoCollapsed,
  homeTo,
}: SidebarProps) {
  return (
    <nav
      aria-label="Main"
      className={cn(
        'no-print fixed top-(--tb-sticky-top) bottom-0 left-0 z-30 flex flex-col border-r border-line bg-surface-raised transition-[width] duration-150',
        collapsed ? 'w-16' : 'w-60',
      )}
    >
      <div
        className={cn(
          'flex h-14 shrink-0 items-center border-b border-line',
          collapsed ? 'justify-center' : 'px-4',
        )}
      >
        <Link to={homeTo} aria-label="Tallybox home" className="rounded-control">
          {collapsed ? logoCollapsed : logo}
        </Link>
      </div>
      <div
        className={cn(
          'flex flex-1 flex-col gap-4 overflow-y-auto py-3',
          collapsed ? 'px-2' : 'px-3',
        )}
      >
        {groups.map((group, index) => (
          <div key={group.label ?? `group-${index}`} className="flex flex-col gap-0.5">
            {group.label ? (
              collapsed ? (
                <hr aria-hidden="true" className="mx-2 mb-1 border-line" />
              ) : (
                <p className="px-3 pb-1 text-caption font-medium text-ink-subtle">{group.label}</p>
              )
            ) : null}
            <ul className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <SidebarLink item={item} collapsed={collapsed} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className={cn('border-t border-line py-2', collapsed ? 'px-2' : 'px-3')}>
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Show labels' : 'Hide labels'}
          title={collapsed ? 'Show labels' : undefined}
          className={cn(
            'flex min-h-(--tb-control) w-full items-center gap-3 rounded-control text-label text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink',
            collapsed ? 'justify-center' : 'px-3',
          )}
        >
          {collapsed ? (
            <PanelLeftOpen aria-hidden="true" className="size-[1.125rem]" />
          ) : (
            <>
              <PanelLeftClose aria-hidden="true" className="size-[1.125rem]" />
              <span aria-hidden="true">Hide labels</span>
            </>
          )}
        </button>
      </div>
    </nav>
  )
}
