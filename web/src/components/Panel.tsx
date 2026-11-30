import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface PanelProps {
  /** Heading inside the panel. */
  title?: ReactNode
  /** One line under the title. */
  description?: ReactNode
  /** Buttons or links beside the heading. */
  actions?: ReactNode
  /**
   * 'none' for content with its own padding (a list or a table): the heading
   * then gets a divider under it. 'lg' for forms.
   */
  padding?: 'none' | 'md' | 'lg'
  /** Keeps the page outline right when a panel sits inside a section. */
  headingLevel?: 2 | 3
  className?: string
  children?: ReactNode
}

/**
 * The one container for grouped content on a page: white, a hairline border,
 * no shadow. Floating things (dialogs, sheets, toasts) are the only ones lifted.
 */
export function Panel({
  title,
  description,
  actions,
  padding = 'md',
  headingLevel = 2,
  className,
  children,
}: PanelProps) {
  const headingId = useId()
  const Heading = headingLevel === 3 ? 'h3' : 'h2'
  const hasHeader = title !== undefined || actions !== undefined
  const Tag = title !== undefined ? 'section' : 'div'
  return (
    <Tag
      aria-labelledby={title !== undefined ? headingId : undefined}
      className={cn(
        'min-w-0 rounded-card border border-line bg-surface-raised',
        // A list or table inside keeps to the panel's rounded corners.
        padding === 'none' && 'overflow-hidden',
        padding === 'md' && 'p-4',
        padding === 'lg' && 'p-5 desk:p-6',
        className,
      )}
    >
      {hasHeader ? (
        <div
          className={cn(
            'flex flex-wrap items-start justify-between gap-x-3 gap-y-2',
            padding === 'none' ? 'border-b border-line px-4 py-3' : 'mb-3',
          )}
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            {title !== undefined ? (
              <Heading id={headingId} className="text-title text-ink">
                {title}
              </Heading>
            ) : null}
            {description ? (
              <p className="text-label font-normal text-ink-muted">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </Tag>
  )
}
