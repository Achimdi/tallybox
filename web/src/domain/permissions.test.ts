import { describe, expect, it } from 'vitest'
import {
  isStaffRole,
  managerMayManage,
  permissionRole,
  roleCan,
  type Action,
  type StaffRole,
} from './permissions'

const ACTIONS: Action[] = [
  'work',
  'sell',
  'view_sales',
  'view_stock',
  'stock',
  'void',
  'manage_staff',
  'audit',
]

describe('who may do what', () => {
  it('lets owners do everything', () => {
    for (const action of ACTIONS) expect(roleCan('owner', action), action).toBe(true)
  })

  it('matches the table the database applies', () => {
    const allowed = (role: StaffRole) => ACTIONS.filter((action) => roleCan(role, action))
    expect(allowed('manager')).toEqual(ACTIONS)
    expect(allowed('sales')).toEqual(['work', 'sell'])
    expect(allowed('inventory')).toEqual(['work', 'view_stock', 'stock'])
    expect(allowed('viewer')).toEqual(['work', 'view_sales', 'view_stock'])
  })

  it('treats staff with no known role as sales staff', () => {
    expect(permissionRole({ role: 'owner' })).toBe('owner')
    expect(permissionRole({ role: 'staff' })).toBe('sales')
    expect(permissionRole({ role: 'staff', staffRole: 'viewer' })).toBe('viewer')
    expect(isStaffRole('manager')).toBe(true)
    expect(isStaffRole('boss')).toBe(false)
  })
})

describe('managers and their staff', () => {
  it('manage only non-managers who work only at their branches', () => {
    expect(managerMayManage(['a', 'b'], { staffRole: 'sales', branchIds: ['a'] })).toBe(true)
    expect(managerMayManage(['a'], { staffRole: 'sales', branchIds: ['a', 'c'] })).toBe(false)
    expect(managerMayManage(['a'], { staffRole: 'manager', branchIds: ['a'] })).toBe(false)
    expect(managerMayManage(['a'], { staffRole: 'viewer', branchIds: [] })).toBe(false)
  })
})
