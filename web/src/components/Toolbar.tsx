import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface ToolbarProps {
  /** Names the group for screen readers, for example "Filter items". */
  label?: string
  className?: string
  children: ReactNode
}

/** Search and filters above a list: one row on wide screens, wrapping on narrow ones. */
export function Toolbar({ label, className, children }: ToolbarProps) {
  return (
    <div
      role={label ? 'group' : undefined}
      aria-label={label}
      className={cn('flex flex-wrap items-end gap-3 desk:gap-2', className)}
    >
      {children}
    </div>
  )
}

/** The part of a toolbar that takes the spare width, usually the search. */
export function ToolbarGrow({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('min-w-0 flex-1 basis-64', className)}>{children}</div>
}
