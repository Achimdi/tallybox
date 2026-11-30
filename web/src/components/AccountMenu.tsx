import { ChevronDown, LogOut, User } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

interface AccountMenuProps {
  name: string
  /** "Owner", "Manager", "Sales staff"… */
  role: string
  /** Extra lines at the top of the menu, such as when access ends. */
  details?: ReactNode
  /** Where Profile goes; none in the developer area. */
  profileTo: string | null
  onSignOut: () => void
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? [parts[0]![0], parts[parts.length - 1]![0]] : [parts[0]?.[0]]
  return letters.join('').toUpperCase() || '?'
}

const ITEM =
  'flex min-h-(--tb-control) cursor-pointer items-center gap-3 rounded-badge px-3 text-body text-ink outline-none data-[highlighted]:bg-surface-sunken'

/** Who is signed in, with Profile and Sign out (tablets and desktops). */
export function AccountMenu({ name, role, details, profileTo, onSignOut }: AccountMenuProps) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="flex min-h-(--tb-control) items-center gap-2.5 rounded-control px-2 text-left hover:bg-surface-sunken">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-caption font-semibold text-primary-pressed"
        >
          {initialsOf(name)}
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="max-w-48 truncate text-label font-semibold text-ink">{name}</span>
          <span className="max-w-48 truncate text-caption text-ink-muted">{role}</span>
        </span>
        <ChevronDown aria-hidden="true" className="icon-sm text-ink-muted" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-40 w-64 rounded-card border border-line bg-surface-raised p-1.5 shadow-raised data-[state=open]:animate-fade-in"
        >
          <div className="flex flex-col gap-0.5 px-3 py-2">
            <span className="text-label font-semibold text-ink">{name}</span>
            <span className="text-caption text-ink-muted">{role}</span>
            {details}
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          {profileTo ? (
            <DropdownMenu.Item asChild>
              <Link to={profileTo} className={ITEM}>
                <User aria-hidden="true" className="icon text-ink-muted" />
                Profile
              </Link>
            </DropdownMenu.Item>
          ) : null}
          <DropdownMenu.Item className={ITEM} onSelect={onSignOut}>
            <LogOut aria-hidden="true" className="icon text-ink-muted" />
            Sign out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
