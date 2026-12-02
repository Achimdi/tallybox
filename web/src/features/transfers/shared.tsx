import type { StockTransfer, TransferBranch } from '@/api/types'
import { StatusChip, type ChipStatus } from '@/components/StatusChip'
import type { TransferStatus } from '@/domain/transfers'
import { useCan } from '@/features/auth/permissions'
import { useSessionUser } from '@/features/auth/session'
import { useBranchChoice } from '@/features/branches/selection'

const CHIP: Record<TransferStatus, ChipStatus> = {
  pending: 'transfer_pending',
  in_transit: 'in_transit',
  received: 'received',
  cancelled: 'transfer_cancelled',
}

export function TransferStatusChip({ status }: { status: TransferStatus }) {
  return <StatusChip status={CHIP[status]} />
}

/** A branch's name, from the transfer branch list (staff don't see every branch otherwise). */
export function branchName(branches: readonly TransferBranch[] | undefined, branchId: string) {
  return branches?.find((branch) => branch.id === branchId)?.name ?? 'Another branch'
}

/** "Main branch → Lekki". */
export function routeOf(branches: readonly TransferBranch[] | undefined, transfer: StockTransfer) {
  return `${branchName(branches, transfer.fromBranchId)} → ${branchName(branches, transfer.toBranchId)}`
}

/** "3 items, 25 in all": what a transfer moves (what was sent, once it was sent). */
export function contentsOf(transfer: StockTransfer): string {
  const lines = transfer.lines.length
  const units = transfer.lines.reduce(
    (sum, line) => sum + (line.quantityDispatched ?? line.quantityRequested),
    0,
  )
  return `${lines} ${lines === 1 ? 'item' : 'items'}, ${units} in all`
}

/**
 * May this person move stock at that branch? Owners anywhere; managers and
 * inventory staff at the branches they work at. The database decides; this
 * only hides what they can't do.
 */
export function useMayStockAt(): (branchId: string) => boolean {
  const user = useSessionUser()
  const can = useCan()
  const choice = useBranchChoice()
  return (branchId) =>
    user.role === 'owner' ||
    (can('stock') && choice.branches.some((branch) => branch.id === branchId))
}
