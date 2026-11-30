import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * The row of buttons that ends a form (Save, Cancel). On a desktop it stays
 * in view at the bottom of the window while the form scrolls; on phones it
 * sits at the end of the form, above the navigation bar.
 */
export function ActionBar({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end',
        'desk:sticky desk:bottom-0 desk:z-10 desk:-mx-1 desk:border-t desk:border-line desk:bg-surface desk:px-1 desk:py-3',
        className,
      )}
    >
      {children}
    </div>
  )
}
