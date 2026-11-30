import { cn } from '@/lib/cn'

/** The sunken track that holds a segmented control or tab list. */
export const SEGMENT_TRACK =
  'flex gap-1 rounded-control border border-line bg-surface-sunken p-1 desk:gap-0.5 desk:p-0.5'

/** One segment. Selected: white with a hairline border and heavier text, not colour alone. */
export function segmentItem(selected: boolean, className?: string): string {
  return cn(
    'flex min-h-(--tb-control) flex-1 items-center justify-center gap-2 rounded-badge border px-3 text-label whitespace-nowrap transition-colors duration-150 desk:min-h-(--tb-control-sm) desk:gap-1.5',
    selected
      ? 'border-line bg-surface-raised font-semibold text-ink'
      : 'border-transparent text-ink-muted hover:text-ink',
    className,
  )
}

/** A count beside a label ("Held 2"). */
export const SEGMENT_COUNT =
  'rounded-full bg-line px-1.5 text-caption font-semibold text-ink tabular-nums'
