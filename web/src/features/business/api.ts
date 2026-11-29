import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApi } from '@/api/context'
import type { BusinessSettingsInput } from '@/api/types'
import { useSession } from '@/features/auth/session'

/** One branch's day, or every branch together (null). */
export function useDashboard(branchId: string | null = null, { enabled = true } = {}) {
  const api = useApi()
  return useQuery({
    queryKey: ['dashboard', branchId ?? 'all'],
    queryFn: () => api.reports.dashboard(branchId),
    enabled,
  })
}

export function useBusinessSettings() {
  const api = useApi()
  return useQuery({ queryKey: ['business'], queryFn: () => api.business.get() })
}

export function useUpdateBusinessSettings() {
  const api = useApi()
  const queryClient = useQueryClient()
  const { refresh } = useSession()
  return useMutation({
    mutationFn: (input: BusinessSettingsInput) => api.business.update(input),
    onSuccess: async (settings) => {
      queryClient.setQueryData(['business'], settings)
      // Name, currency and timezone are shown everywhere: ask for the session again.
      await refresh()
      await queryClient.invalidateQueries()
    },
  })
}
