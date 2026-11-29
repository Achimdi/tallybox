import type { ReactNode } from 'react'
import { permissionRole, roleCan, type Action, type StaffRole } from '@/domain/permissions'
import { useSessionUser } from './session'

interface PersonFacts {
  role: string
  staffRole?: StaffRole | null | undefined
}

/**
 * Managers, inventory staff and viewers use the owner's screens (only what
 * their role allows, at their branches). Sales staff have the staff screens.
 */
export function usesManageArea(user: PersonFacts): boolean {
  return user.role === 'owner' || (user.role === 'staff' && permissionRole(user) !== 'sales')
}

/**
 * What the signed-in person may do, at some branch. The server decides for
 * real, branch by branch; screens use this only to show what can be done.
 */
export function useCan(): (action: Action | 'owner') => boolean {
  const user = useSessionUser()
  const role = permissionRole(user)
  return (action) => (action === 'owner' ? role === 'owner' : roleCan(role, action))
}

/** Shows its children only to someone who may do this (owners: always). */
export function Can({ action, children }: { action: Action | 'owner'; children: ReactNode }) {
  const can = useCan()
  return can(action) ? children : null
}
