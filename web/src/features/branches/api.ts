import { useQuery } from '@tanstack/react-query'
import { useApi } from '@/api/context'

export const BRANCHES_KEY = ['branches'] as const

/** The business's branches: the main one first. Staff see open ones only. */
export function useBranches() {
  const api = useApi()
  return useQuery({
    queryKey: BRANCHES_KEY,
    queryFn: () => api.branches.list(),
    staleTime: 60_000,
  })
}
