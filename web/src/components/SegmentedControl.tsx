import { cn } from '@/lib/cn'
import { SEGMENT_COUNT, SEGMENT_TRACK, segmentItem } from './segment-styles'

export interface SegmentOption<Value extends string> {
  value: Value
  label: string
  count?: number
}

interface SegmentedControlProps<Value extends string> {
  /** Names the choice for screen readers, for example "Show". */
  label: string
  options: readonly SegmentOption<Value>[]
  value: Value
  onChange: (value: Value) => void
  className?: string
}

/**
 * Switches between views of the same thing (On sale, Low stock, Archived).
 * Filters that narrow a list stay FilterChips.
 */
export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<Value>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(SEGMENT_TRACK, 'max-w-full overflow-x-auto', className)}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={segmentItem(selected, 'shrink-0')}
          >
            {option.label}
            {option.count !== undefined ? (
              <span className={SEGMENT_COUNT}>{option.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
