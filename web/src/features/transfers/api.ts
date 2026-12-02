import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApi } from '@/api/context'
import type { StockTransfer, TransferFilter, TransferInput } from '@/api/types'
import type { LineQuantity } from '@/domain/transfers'
import { useCan } from '@/features/auth/permissions'
import { ITEMS_KEY } from '@/features/items/api'

const PAGE_SIZE = 25

/** Every branch by name (closed ones too), for people who may see stock. */
export function useTransferBranches({ enabled = true }: { enabled?: boolean } = {}) {
  const api = useApi()
  return useQuery({
    enabled,
    queryKey: ['transfers', 'branches'],
    queryFn: () => api.transfers.branches(),
    staleTime: 60_000,
  })
}

/** Transfers need two open branches; the menus show them only then. */
export function useShowTransfers(): boolean {
  const canView = useCan()('view_stock')
  const branches = useTransferBranches({ enabled: canView })
  return canView && (branches.data ?? []).filter((branch) => branch.active).length > 1
}

/** Transfers, newest first, a page at a time. */
export function useTransfers(
  filter: Omit<TransferFilter, 'offset' | 'limit'>,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const api = useApi()
  return useInfiniteQuery({
    enabled,
    queryKey: ['transfers', 'list', filter],
    queryFn: ({ pageParam }) =>
      api.transfers.list({ ...filter, offset: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.rows.length, 0)
      return loaded < last.total ? loaded : undefined
    },
  })
}

export function useTransfer(transferId: string) {
  const api = useApi()
  return useQuery({
    queryKey: ['transfers', 'one', transferId],
    queryFn: () => api.transfers.get(transferId),
  })
}

/** After any step: the transfer, the lists, and every stock number it may have moved. */
function useAfterTransferChange() {
  const queryClient = useQueryClient()
  return (transfer?: StockTransfer) => {
    if (transfer) queryClient.setQueryData(['transfers', 'one', transfer.id], transfer)
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: ['transfers'] }),
      queryClient.invalidateQueries({ queryKey: ITEMS_KEY }),
      queryClient.invalidateQueries({ queryKey: ['supplies'] }),
      queryClient.invalidateQueries({ queryKey: ['stock'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ])
  }
}

export function useCreateTransfer() {
  const api = useApi()
  const refresh = useAfterTransferChange()
  return useMutation({
    mutationFn: (input: TransferInput) => api.transfers.create(input),
    onSuccess: (transfer) => refresh(transfer),
  })
}

export function useDispatchTransfer() {
  const api = useApi()
  const refresh = useAfterTransferChange()
  return useMutation({
    mutationFn: (input: { transferId: string; lines?: LineQuantity[] }) =>
      api.transfers.dispatch(input),
    onSuccess: (transfer) => refresh(transfer),
  })
}

export function useReceiveTransfer() {
  const api = useApi()
  const refresh = useAfterTransferChange()
  return useMutation({
    mutationFn: (input: { transferId: string; lines: LineQuantity[]; discrepancyNote: string }) =>
      api.transfers.receive(input),
    onSuccess: (transfer) => refresh(transfer),
  })
}

export function useCancelTransfer() {
  const api = useApi()
  const refresh = useAfterTransferChange()
  return useMutation({
    mutationFn: (transferId: string) => api.transfers.cancel(transferId),
    onSuccess: (transfer) => refresh(transfer),
  })
}
