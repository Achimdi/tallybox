import {
  ChartColumn,
  CirclePlus,
  Ellipsis,
  KeyRound,
  LayoutDashboard,
  Package,
  ReceiptText,
  Store,
  User,
} from 'lucide-react'
import type { NavItem } from '@/components/AppNav'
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
