import { cn } from '@/lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost'
export type ButtonSize = 'sm' | 'md' | 'lg'

const BASE =
  'inline-flex items-center justify-center gap-2 desk:gap-1.5 rounded-control font-semibold select-none ' +
  'transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ' +
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-on-primary enabled:hover:bg-primary-hover enabled:active:bg-primary-pressed',
  secondary:
    'border border-line-control bg-surface-raised text-ink enabled:hover:bg-surface-sunken enabled:active:bg-line',
  ghost:
    'text-primary enabled:hover:bg-primary-soft enabled:active:bg-teal-100 enabled:active:text-primary-pressed',
  danger: 'bg-error text-white enabled:hover:bg-error-strong enabled:active:bg-error-strong',
  /** For a destructive action that is not the main one on the screen (Void, Delete). */
  'danger-ghost': 'text-error-strong enabled:hover:bg-error-soft enabled:active:bg-error-soft',
}

// Touch screens: every size is at least 48px. Desktop with a mouse: 32, 40 and 48px.
const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-(--tb-control-sm) px-4 text-label desk:px-3',
  md: 'min-h-(--tb-control) px-5 text-body desk:px-4',
  lg: 'min-h-(--tb-control-lg) px-6 text-body-lg desk:px-5',
}

interface ButtonStyleOptions {
  variant?: ButtonVariant
  size?: ButtonSize
  fullWidth?: boolean
}

/** Shared look for <Button> and for links that should look like buttons. */
export function buttonClasses({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
}: ButtonStyleOptions = {}): string {
  return cn(BASE, VARIANTS[variant], SIZES[size], fullWidth && 'w-full')
}
