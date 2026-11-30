import type { LucideIcon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  /** Said by screen readers and shown as a tooltip: what the button does. */
  label: string
  icon: LucideIcon
  variant?: 'ghost' | 'secondary' | 'danger-ghost'
  /** 'sm' for rows in a table on desktop; still 48px on touch screens. */
  size?: 'sm' | 'md'
}

const VARIANTS = {
  ghost: 'text-ink-muted enabled:hover:bg-surface-sunken enabled:hover:text-ink',
  secondary:
    'border border-line-control bg-surface-raised text-ink enabled:hover:bg-surface-sunken',
  'danger-ghost': 'text-error-strong enabled:hover:bg-error-soft',
} as const

/** A button that is only an icon. The label is required, so it is never unnamed. */
export function IconButton({
  label,
  icon: Icon,
  variant = 'ghost',
  size = 'md',
  type = 'button',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-control transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'size-(--tb-control-sm)' : 'size-(--tb-control)',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      <Icon aria-hidden="true" className="icon" />
    </button>
  )
}
