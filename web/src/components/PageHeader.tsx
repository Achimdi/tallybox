import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { BackLink } from './BackLink'

interface PageHeaderProps {
  title: ReactNode
  /** A line under the title: a date, a code, what the page shows. */
  subtitle?: ReactNode
  /** Status chips beside the title. */
  meta?: ReactNode
  /** The screen one level up, for screens below the main navigation. */
  back?: { to: string; label: string }
  /** Buttons for this screen: beside the title on wide screens, under it on phones. */
  actions?: ReactNode
  className?: string
}

/** The top of every screen: back link, title, chips, a line of context and the actions. */
export function PageHeader({ title, subtitle, meta, back, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('flex flex-col gap-1', className)}>
      {back ? <BackLink to={back.to} label={back.label} /> : null}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-title-lg break-words text-ink">{title}</h1>
            {meta}
          </div>
          {subtitle ? <div className="text-body text-ink-muted">{subtitle}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  )
}
