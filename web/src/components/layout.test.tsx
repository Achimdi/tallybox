import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Pencil } from 'lucide-react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataTable } from './DataTable'
import { IconButton } from './IconButton'
import { ListItem } from './ListItem'
import { PageHeader } from './PageHeader'
import { Panel } from './Panel'
import { SegmentedControl } from './SegmentedControl'

function inRouter(element: React.ReactNode) {
  const router = createMemoryRouter([
    { path: '/', element },
    { path: '/items/:id', element: <p>Item page</p> },
  ])
  render(<RouterProvider router={router} />)
  return router
}

const ROWS = [
  { id: 'a', name: 'Paracetamol', stock: 48 },
  { id: 'b', name: 'Bottled water', stock: 6 },
]

function itemsTable() {
  return (
    <DataTable
      caption="Items"
      rows={ROWS}
      rowKey={(row) => row.id}
      rowHref={(row) => `/items/${row.id}`}
      columns={[
        { key: 'name', header: 'Name', cell: (row) => row.name },
        { key: 'stock', header: 'Stock', align: 'right', cell: (row) => row.stock },
      ]}
      mobileRow={(row) => <ListItem to={`/items/${row.id}`} title={row.name} />}
    />
  )
}

/** Pretends the window is at least as wide as a tablet. */
function wideWindow() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('min-width: 768px'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DataTable', () => {
  it('shows list rows on phones, once each', () => {
    inRouter(itemsTable())
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /Paracetamol/ })).toHaveLength(1)
  })

  it('shows a table on wider screens, with one link per row', async () => {
    wideWindow()
    const router = inRouter(itemsTable())
    const table = screen.getByRole('table', { name: 'Items' })
    expect(within(table).getByRole('columnheader', { name: 'Stock' })).toHaveClass('text-right')
    expect(within(table).getAllByRole('link')).toHaveLength(2)
    // A click anywhere on the row opens it.
    await userEvent.click(within(table).getByText('6'))
    expect(router.state.location.pathname).toBe('/items/b')
  })
})

describe('PageHeader', () => {
  it('has the title as the page heading, a back link and the actions', () => {
    inRouter(
      <PageHeader
        back={{ to: '/', label: 'Items' }}
        title="Paracetamol"
        subtitle="Medicines"
        actions={<button type="button">Edit</button>}
      />,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Paracetamol' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Items' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })
})

describe('Panel', () => {
  it('is a labelled section when it has a title', () => {
    render(<Panel title="Prices">₦450.00</Panel>)
    expect(screen.getByRole('region', { name: 'Prices' })).toHaveTextContent('₦450.00')
  })
})

describe('SegmentedControl', () => {
  it('marks the chosen view and reports a new choice', async () => {
    const onChange = vi.fn()
    render(
      <SegmentedControl
        label="Show"
        value="on_sale"
        onChange={onChange}
        options={[
          { value: 'on_sale', label: 'On sale', count: 39 },
          { value: 'archived', label: 'Archived', count: 1 },
        ]}
      />,
    )
    const group = screen.getByRole('radiogroup', { name: 'Show' })
    expect(within(group).getByRole('radio', { name: /On sale/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await userEvent.click(within(group).getByRole('radio', { name: /Archived/ }))
    expect(onChange).toHaveBeenCalledWith('archived')
  })
})

describe('IconButton', () => {
  it('is named by its label', () => {
    render(<IconButton label="Edit Paracetamol" icon={Pencil} />)
    expect(screen.getByRole('button', { name: 'Edit Paracetamol' })).toBeInTheDocument()
  })
})
