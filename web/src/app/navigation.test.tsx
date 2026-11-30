import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { signedInTestApi } from '@/test/mockApi'
import { renderApp } from '@/test/render'
import { sidebarNavFor } from './paths'

const labels = (groups: ReturnType<typeof sidebarNavFor>) =>
  groups.flatMap((group) => group.items.map((item) => item.label))

describe('the desktop sidebar', () => {
  it('lists every owner screen, in groups', () => {
    const groups = sidebarNavFor('owner', { role: 'owner' }, { showBranches: true })
    expect(groups.map((group) => group.label)).toEqual([null, 'Sell', 'Stock', 'Manage', null])
    expect(labels(groups)).toEqual([
      'Dashboard',
      'Reports',
      'New order',
      'Orders',
      'Items',
      'Supplies',
      'Restock',
      'Stock ledger',
      'Staff',
      'Branches',
      'Business settings',
      'Help',
    ])
  })

  it('shows Branches only once they are switched on', () => {
    const groups = sidebarNavFor('owner', { role: 'owner' }, { showBranches: false })
    expect(labels(groups)).not.toContain('Branches')
  })

  it('follows the same permissions as the screens', () => {
    const inventory = labels(
      sidebarNavFor('owner', { role: 'staff', staffRole: 'inventory' }, { showBranches: true }),
    )
    expect(inventory).toEqual(['Items', 'Supplies', 'Restock', 'Stock ledger', 'Help'])
    const manager = labels(
      sidebarNavFor('owner', { role: 'staff', staffRole: 'manager' }, { showBranches: true }),
    )
    expect(manager).toContain('Staff')
    expect(manager).not.toContain('Business settings')
    expect(manager).not.toContain('Branches')
  })

  it('gives sales staff their own screens (Profile is in the account menu)', () => {
    expect(labels(sidebarNavFor('staff', { role: 'staff' }, { showBranches: false }))).toEqual([
      'New order',
      'My orders',
      'Items',
    ])
  })
})

/** Pretends the window is a desktop. */
function desktopWindow() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: /min-width: (768|1024)px/.test(query),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the desktop shell', () => {
  it('shows the sidebar, which can hide its labels and remembers it', async () => {
    desktopWindow()
    const test = await signedInTestApi('owner')
    renderApp({ path: '/owner/dashboard', api: test.api })
    const navs = await screen.findAllByRole('navigation', { name: 'Main' })
    const sidebar = navs.find((nav) => within(nav).queryByRole('link', { name: 'Stock ledger' }))!
    expect(within(sidebar).getByRole('link', { name: 'Business settings' })).toHaveAttribute(
      'href',
      '/owner/settings',
    )
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Hide labels' }))
    expect(within(sidebar).getByRole('button', { name: 'Show labels' })).toBeInTheDocument()
    expect(window.localStorage.getItem('tb.sidebar')).toBe('collapsed')
    // The labels stay for screen readers.
    expect(within(sidebar).getByRole('link', { name: 'Stock ledger' })).toBeInTheDocument()
  })

  it('has an account menu with Profile and Sign out', async () => {
    desktopWindow()
    const test = await signedInTestApi('owner')
    const { router } = renderApp({ path: '/owner/dashboard', api: test.api })
    await userEvent.click(await screen.findByRole('button', { name: /Amaka Okoro/ }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText(/Access ends/)).toBeInTheDocument()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Profile' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/owner/profile'))
  })
})
