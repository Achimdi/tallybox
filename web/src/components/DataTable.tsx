import { ChevronRight } from 'lucide-react'
import { Fragment, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { cn } from '@/lib/cn'
import { DESKTOP_SCREEN, useMediaQuery, WIDE_SCREEN } from '@/lib/useMediaQuery'
import { useScrollsSideways } from '@/lib/useScrollsSideways'
import { ListGroup } from './ListItem'

export interface Column<Row> {
  key: string
  header: ReactNode
  cell: (row: Row) => ReactNode
  /** Numbers and money are right-aligned so their digits line up. */
  align?: 'left' | 'right'
  /** Shown only from this width up, to keep tablets readable. */
  from?: 'lg' | 'xl'
  className?: string
}

interface DataTableProps<Row> {
  /** What the table lists, for screen readers ("Items"). */
  caption: string
  columns: readonly Column<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row) => string
  /** Each row opens this screen. The first column becomes the link. */
  rowHref?: (row: Row) => string
  /** How one row looks on phones: the list rows the screen uses today. */
  mobileRow?: (row: Row) => ReactNode
  /**
   * Where the table takes over from the rows: tablets ('md', the default) or
   * desktops ('lg'), for lists whose rows say more than a tablet's columns can.
   */
  tableFrom?: 'md' | 'lg'
  className?: string
}

const FROM = { lg: 'hidden lg:table-cell', xl: 'hidden xl:table-cell' } as const

/**
 * A list as a table on tablets and desktops (columns, figures right-aligned),
 * and as the familiar list rows on phones (or below `tableFrom`). Only one of the two is ever in
 * the page, so screen readers and tests find each row once.
 */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  rowHref,
  mobileRow,
  tableFrom = 'md',
  className,
}: DataTableProps<Row>) {
  const wide = useMediaQuery(tableFrom === 'lg' ? DESKTOP_SCREEN : WIDE_SCREEN)
  const navigate = useNavigate()
  // A table wider than its frame scrolls sideways; keyboards must reach that too.
  const { attach, props: scrollProps } = useScrollsSideways<HTMLDivElement>(caption, [
    wide,
    rows.length,
  ])

  if (!wide && mobileRow) {
    return (
      <ListGroup className={className}>
        {rows.map((row) => (
          <Fragment key={rowKey(row)}>{mobileRow(row)}</Fragment>
        ))}
      </ListGroup>
    )
  }

  // A click anywhere on a row opens it; keyboards and screen readers use the link.
  const openRow = (href: string) => (event: MouseEvent<HTMLTableRowElement>) => {
    if ((event.target as HTMLElement).closest('a, button, input, select, label')) return
    void navigate(href)
  }

  return (
    <div
      ref={attach}
      {...scrollProps}
      className={cn(
        'min-w-0 overflow-x-auto rounded-card border border-line bg-surface-raised',
        className,
      )}
    >
      <table className="w-full border-collapse text-left text-body">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line bg-surface text-label text-ink-muted">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  'h-10 px-4 font-medium whitespace-nowrap desk:h-9 desk:px-3',
                  column.align === 'right' && 'text-right',
                  column.from && FROM[column.from],
                  column.className,
                )}
              >
                {column.header}
              </th>
            ))}
            {rowHref ? (
              <th scope="col" className="w-10">
                <span className="sr-only">Open</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => {
            const href = rowHref?.(row)
            return (
              <tr
                key={rowKey(row)}
                onClick={href ? openRow(href) : undefined}
                className={cn(
                  href &&
                    'cursor-pointer transition-colors duration-150 focus-within:bg-surface hover:bg-surface',
                )}
              >
                {columns.map((column, index) => (
                  <td
                    key={column.key}
                    className={cn(
                      'h-(--tb-row) px-4 py-2 align-middle desk:px-3',
                      column.align === 'right' && 'text-right tabular-nums',
                      column.from && FROM[column.from],
                      column.className,
                    )}
                  >
                    {index === 0 && href ? (
                      <Link to={href} className="block py-0.5 font-medium text-ink hover:underline">
                        {column.cell(row)}
                      </Link>
                    ) : (
                      column.cell(row)
                    )}
                  </td>
                ))}
                {href ? (
                  <td className="w-10 pr-3 text-ink-subtle">
                    <ChevronRight aria-hidden="true" className="icon" />
                  </td>
                ) : null}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
