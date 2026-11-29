import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApi } from '@/api/context'
import type { NewStaffInput } from '@/api/types'
import type { StaffRole } from '@/domain/permissions'

const STAFF_KEY = ['staff'] as const

/** Staff accounts: all of them for the owner, a manager's branches' for a manager. */
export function useStaffList({ enabled = true }: { enabled?: boolean } = {}) {
  const api = useApi()
  return useQuery({ queryKey: STAFF_KEY, queryFn: () => api.staff.list(), enabled })
}

export function useCreateStaff() {
  const api = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: NewStaffInput) => api.staff.create(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STAFF_KEY }),
  })
}

export function useResetStaffPassword() {
  const api = useApi()
  return useMutation({
    mutationFn: (input: { staffId: string; newPassword: string }) => api.staff.resetPassword(input),
  })
}

export function useSetStaffActive() {
  const api = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { staffId: string; active: boolean }) => api.staff.setActive(input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STAFF_KEY }),
  })
}

export function useSetStaffRole() {
  const api = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { staffId: string; staffRole: StaffRole }) => api.staff.setRole(input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STAFF_KEY }),
  })
}

export function useSetStaffBranches() {
  const api = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { staffId: string; branchIds: string[] }) => api.staff.setBranches(input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STAFF_KEY }),
  })
}
