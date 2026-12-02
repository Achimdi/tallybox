/**
 * Who may do what. Owners may do everything, at every branch. Staff have one
 * role, the same at every branch they work at, and act only at those branches.
 *
 * The database applies exactly this table (private.role_can in
 * supabase/migrations/..._staff_roles.sql); the app uses it to show only
 * what a person can do. If you change one, change the other.
 */

export type StaffRole = 'manager' | 'sales' | 'inventory' | 'viewer'

export const STAFF_ROLES: readonly { value: StaffRole; label: string; description: string }[] = [
  {
    value: 'sales',
    label: 'Sales staff',
    description: 'Takes orders and sees their own sales.',
  },
  {
    value: 'manager',
    label: 'Manager',
    description:
      "Runs their branches: sales, stock, deliveries, counts and transfers, voids, and their branches' staff.",
  },
  {
    value: 'inventory',
    label: 'Inventory staff',
    description: 'Records deliveries, stock counts and transfers. Does not sell.',
  },
  {
    value: 'viewer',
    label: 'Viewer',
    description: "Sees their branches' sales, stock and reports. Changes nothing.",
  },
]

export function isStaffRole(value: unknown): value is StaffRole {
  return STAFF_ROLES.some((role) => role.value === value)
}

export function staffRoleLabel(role: StaffRole): string {
  return STAFF_ROLES.find((entry) => entry.value === role)?.label ?? 'Staff'
}

/**
 * work:         be at a branch at all (see it, its stock, its item list)
 * sell:         take and hold orders
 * view_sales:   the branch's orders, dashboard and reports
 * view_stock:   the branch's stock ledger and deliveries
 * stock:        record deliveries, stock counts and transfers between branches
 * void:         cancel orders
 * manage_staff: turn the branch's staff on or off, reset their passwords
 * audit:        read the branch's audit log
 */
export type Action =
  'work' | 'sell' | 'view_sales' | 'view_stock' | 'stock' | 'void' | 'manage_staff' | 'audit'

const TABLE: Record<Action, readonly StaffRole[]> = {
  work: ['manager', 'sales', 'inventory', 'viewer'],
  sell: ['manager', 'sales'],
  view_sales: ['manager', 'viewer'],
  view_stock: ['manager', 'inventory', 'viewer'],
  stock: ['manager', 'inventory'],
  void: ['manager'],
  manage_staff: ['manager'],
  audit: ['manager'],
}

/** May this role do this (at a branch they work at)? */
export function roleCan(role: 'owner' | StaffRole, action: Action): boolean {
  return role === 'owner' || TABLE[action].includes(role)
}

/** A signed-in person's role for permissions: the owner, or their staff role (sales if unknown). */
export function permissionRole(user: {
  role: string
  staffRole?: StaffRole | null | undefined
}): 'owner' | StaffRole {
  if (user.role === 'owner') return 'owner'
  return user.staffRole ?? 'sales'
}

/**
 * May a manager manage (turn on or off, reset the password of) this staff
 * member? Not another manager, and only someone who works only at branches the
 * manager works at.
 */
export function managerMayManage(
  managerBranchIds: readonly string[],
  staff: { staffRole: StaffRole; branchIds: readonly string[] },
): boolean {
  return (
    staff.staffRole !== 'manager' &&
    staff.branchIds.length > 0 &&
    staff.branchIds.every((branchId) => managerBranchIds.includes(branchId))
  )
}
