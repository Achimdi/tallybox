import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApi } from '@/api/context'
import type { BranchInput } from '@/api/types'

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

/**
 * After a change to branches: the list, and everything shown per branch (a
 * new main branch changes what "no branch" means everywhere).
 */
function useAfterBranchChange() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries()
}

export function useCreateBranch() {
  const api = useApi()
  const refresh = useAfterBranchChange()
  return useMutation({
    mutationFn: (input: BranchInput) => api.branches.create(input),
    onSettled: refresh,
  })
}

export function useUpdateBranch() {
  const api = useApi()
  const refresh = useAfterBranchChange()
  return useMutation({
    mutationFn: (input: BranchInput) => api.branches.update(input),
    onSettled: refresh,
  })
}

export function useSetBranchActive() {
  const api = useApi()
  const refresh = useAfterBranchChange()
  return useMutation({
    mutationFn: (input: { branchId: string; active: boolean }) => api.branches.setActive(input),
    onSettled: refresh,
  })
}

export function useSetDefaultBranch() {
  const api = useApi()
  const refresh = useAfterBranchChange()
  return useMutation({
    mutationFn: (branchId: string) => api.branches.setDefault(branchId),
    onSettled: refresh,
  })
}
