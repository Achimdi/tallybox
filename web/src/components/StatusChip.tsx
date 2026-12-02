import {
  Ban,
  CalendarClock,
  CalendarX,
  Infinity as InfinityIcon,
  Check,
  CircleCheck,
  Clock,
  CloudAlert,
  CloudUpload,
  DoorClosed,
  PackageCheck,
  PackageX,
  Star,
  Truck,
  WifiOff,
  TriangleExclamationPoint,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/cn'

export type ChipStatus =
  // Orders
  | 'completed'
  | 'voided'
  | 'held'
  // Sales made offline
  | 'waiting_to_send'
  | 'send_failed'
  | 'sold_offline'
  | 'check_this'
  // Stock
  | 'in_stock'
  | 'low_stock'
  | 'out_of_stock'
  // Businesses and accounts
  | 'active'
  | 'suspended'
  // Branches
  | 'main_branch'
  | 'closed'
  // Access periods
  | 'ending_soon'
  | 'access_ended'
  | 'open_ended'
  // Stock transfers
  | 'transfer_pending'
  | 'in_transit'
  | 'received'
  | 'transfer_cancelled'
  // Activation codes
  | 'unused'
  | 'used'
  | 'revoked'
  | 'expired'

interface ChipStyle {
  label: string
  icon: LucideIcon
  className: string
}

const GOOD = 'bg-success-soft text-success'
const BAD = 'bg-error-soft text-error-strong'
const WAITING = 'bg-info-soft text-info'
const CAUTION = 'bg-warning-soft text-warning'

// Every status has a color AND an icon AND a word, never color alone.
const STYLES: Record<ChipStatus, ChipStyle> = {
  completed: { label: 'Completed', icon: CircleCheck, className: GOOD },
  voided: { label: 'Voided', icon: Ban, className: BAD },
  held: { label: 'Held', icon: Clock, className: WAITING },
  waiting_to_send: { label: 'Waiting to send', icon: CloudUpload, className: WAITING },
  send_failed: { label: "Couldn't send", icon: CloudAlert, className: BAD },
  sold_offline: { label: 'Sold offline', icon: WifiOff, className: WAITING },
  check_this: { label: 'Check this', icon: TriangleExclamationPoint, className: CAUTION },
  in_stock: { label: 'In stock', icon: Check, className: GOOD },
  low_stock: { label: 'Low stock', icon: TriangleExclamationPoint, className: CAUTION },
  out_of_stock: { label: 'Out of stock', icon: PackageX, className: BAD },
  active: { label: 'Active', icon: Check, className: GOOD },
  suspended: { label: 'Suspended', icon: Ban, className: BAD },
  main_branch: { label: 'Main', icon: Star, className: WAITING },
  closed: { label: 'Closed', icon: DoorClosed, className: CAUTION },
  ending_soon: { label: 'Ending soon', icon: CalendarClock, className: CAUTION },
  access_ended: { label: 'Access ended', icon: CalendarX, className: BAD },
  open_ended: { label: 'Open-ended', icon: InfinityIcon, className: GOOD },
  transfer_pending: { label: 'Pending', icon: Clock, className: WAITING },
  // On its way: someone at the receiving branch has something to do.
  in_transit: { label: 'In transit', icon: Truck, className: CAUTION },
  received: { label: 'Received', icon: PackageCheck, className: GOOD },
  transfer_cancelled: { label: 'Cancelled', icon: Ban, className: WAITING },
  unused: { label: 'Unused', icon: Clock, className: WAITING },
  used: { label: 'Used', icon: CircleCheck, className: GOOD },
  revoked: { label: 'Revoked', icon: Ban, className: BAD },
  expired: { label: 'Expired', icon: TriangleExclamationPoint, className: CAUTION },
}

interface StatusChipProps {
  status: ChipStatus
  /** Replace the default wording, for example "3 left". */
  label?: string
  className?: string
}

export function StatusChip({ status, label, className }: StatusChipProps) {
  const style = STYLES[status]
  const Icon = style.icon
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-badge px-2 py-1 text-caption font-semibold whitespace-nowrap desk:py-0.5',
        style.className,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {label ?? style.label}
    </span>
  )
}
