import type { StaffRole } from '@/domain/permissions'
import { usesManageArea } from '@/features/auth/permissions'

/**
 * Selling screens are shared by sales staff and by those who use the owner's
 * screens (owners and managers); each has its own address prefix.
 */
export function portalBase(user: {
  role: string
  staffRole?: StaffRole | null
}): '/staff' | '/owner' {
  return usesManageArea(user) ? '/owner' : '/staff'
}
