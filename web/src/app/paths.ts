import {
  ArrowLeftRight,
  Boxes,
  ChartColumn,
  CirclePlus,
  Ellipsis,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Package,
  ReceiptText,
  ScrollText,
  Settings,
  Store,
  Truck,
  User,
  Users,
} from 'lucide-react'
import type { NavGroup, NavItem } from '@/components/AppNav'
import { permissionRole, roleCan, type Action, type StaffRole } from '@/domain/permissions'
import type { Role } from '@/features/auth/session'

/** Each role has its own area of the app, and each area has its own navigation. */
export type Portal = 'staff' | 'owner' | 'admin'

export const PORTAL_FOR_ROLE: Record<Role, Portal> = {
  staff: 'staff',
  owner: 'owner',
  super_admin: 'admin',
}

/** Where someone lands after signing in. */
export function homePathFor(user: { role: Role; staffRole?: StaffRole | null }): string {
  if (user.role === 'super_admin') return '/admin/businesses'
  if (user.role === 'owner') return '/owner/dashboard'
  const staffRole = permissionRole(user)
  if (staffRole === 'manager' || staffRole === 'viewer') return '/owner/dashboard'
  if (staffRole === 'inventory') return '/owner/items'
  return '/staff/new-order'
}

export const PORTAL_NAV: Record<Portal, readonly NavItem[]> = {
  staff: [
    { to: '/staff/new-order', label: 'New order', icon: CirclePlus },
    { to: '/staff/orders', label: 'My orders', icon: ReceiptText },
    { to: '/staff/items', label: 'Items', icon: Package },
    { to: '/staff/profile', label: 'Profile', icon: User },
  ],
  owner: [
    { to: '/owner/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/owner/orders', label: 'Orders', icon: ReceiptText },
    { to: '/owner/items', label: 'Items', icon: Package },
    { to: '/owner/reports', label: 'Reports', icon: ChartColumn },
    { to: '/owner/more', label: 'More', icon: Ellipsis },
  ],
  admin: [
    { to: '/admin/businesses', label: 'Businesses', icon: Store },
    { to: '/admin/codes', label: 'Codes', icon: KeyRound },
  ],
}

/** What each of the owner's screens needs (managers, inventory staff and viewers use them too). */
const OWNER_NAV_NEEDS: Record<string, Action> = {
  '/owner/dashboard': 'view_sales',
  '/owner/orders': 'view_sales',
  '/owner/items': 'work',
  '/owner/reports': 'view_sales',
  '/owner/more': 'work',
}

/** The navigation this person sees: only the screens their role allows. */
export function portalNavFor(
  portal: Portal,
  user: { role: Role; staffRole?: StaffRole | null } | null,
): readonly NavItem[] {
  if (portal !== 'owner' || !user) return PORTAL_NAV[portal]
  const role = permissionRole(user)
  return PORTAL_NAV.owner.filter((item) => roleCan(role, OWNER_NAV_NEEDS[item.to] ?? 'work'))
}

/**
 * The desktop sidebar: every screen this person may open, in groups, with the
 * same permission checks as the screens themselves (Profile is in the account
 * menu). Branches show once they are switched on or there are several, as on
 * the More screen.
 */
export function sidebarNavFor(
  portal: Portal,
  user: { role: Role; staffRole?: StaffRole | null } | null,
  { showBranches, showTransfers = false }: { showBranches: boolean; showTransfers?: boolean },
): readonly NavGroup[] {
  if (portal === 'staff') {
    return [{ label: null, items: PORTAL_NAV.staff.filter((item) => item.to !== '/staff/profile') }]
  }
  if (portal === 'admin' || !user) return [{ label: null, items: PORTAL_NAV[portal] }]
  const role = permissionRole(user)
  const owner = role === 'owner'
  const can = (action: Action) => roleCan(role, action)
  const groups: NavGroup[] = [
    {
      label: null,
      items: [
        ...(can('view_sales')
          ? [{ to: '/owner/dashboard', label: 'Dashboard', icon: LayoutDashboard }]
          : []),
        ...(can('view_sales')
          ? [{ to: '/owner/reports', label: 'Reports', icon: ChartColumn }]
          : []),
      ],
    },
    {
      label: 'Sell',
      items: [
        ...(can('sell') ? [{ to: '/owner/new-order', label: 'New order', icon: CirclePlus }] : []),
        ...(can('view_sales') ? [{ to: '/owner/orders', label: 'Orders', icon: ReceiptText }] : []),
      ],
    },
    {
      label: 'Stock',
      items: [
        { to: '/owner/items', label: 'Items', icon: Package },
        { to: '/owner/supplies', label: 'Supplies', icon: Boxes },
        ...(can('stock') ? [{ to: '/owner/restock', label: 'Restock', icon: Truck }] : []),
        ...(can('view_stock') && showTransfers
          ? [{ to: '/owner/transfers', label: 'Transfers', icon: ArrowLeftRight }]
          : []),
        ...(can('view_stock')
          ? [{ to: '/owner/ledger', label: 'Stock ledger', icon: ScrollText }]
          : []),
      ],
    },
    {
      label: 'Manage',
      items: [
        ...(can('manage_staff') ? [{ to: '/owner/staff', label: 'Staff', icon: Users }] : []),
        ...(owner && showBranches
          ? [{ to: '/owner/branches', label: 'Branches', icon: Store }]
          : []),
        ...(owner ? [{ to: '/owner/settings', label: 'Business settings', icon: Settings }] : []),
      ],
    },
    { label: null, items: [{ to: '/owner/help', label: 'Help', icon: LifeBuoy }] },
  ]
  return groups.filter((group) => group.items.length > 0)
}

/** Where "Profile" is for this area (the developer area has none). */
export function profilePathFor(portal: Portal): string | null {
  if (portal === 'staff') return '/staff/profile'
  if (portal === 'owner') return '/owner/profile'
  return null
}
