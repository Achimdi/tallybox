import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createTestApi, DEMO, signedInTestApi } from '@/test/mockApi'
import { renderApp } from '@/test/render'

/**
 * Staff roles in the screens, on the demo shop: Kemi manages Lekki, Femi does
 * deliveries and counts at the main branch. The server decides what they may
 * do; the screens show only that.
 */

async function signedInStaff(username: string) {
  const test = createTestApi()
  const result = await test.api.auth.signIn({ ...DEMO.staff, username })
  if (result.kind !== 'user') throw new Error(`demo ${username} could not sign in`)
  return test
}

describe('a manager', () => {
  it('lands on their branch dashboard, with their branch staff and no owner settings', async () => {
    const test = await signedInStaff('kemi')
    renderApp({ path: '/', api: test.api })
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(await screen.findByText('Sales today')).toBeInTheDocument()
    expect(screen.getByText(/Kemi Ola · Manager/)).toBeInTheDocument()
    // Only their branch, so no "All branches".
    expect(screen.queryByRole('option', { name: 'All branches' })).not.toBeInTheDocument()

    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]!
    await userEvent.click(within(nav).getByRole('link', { name: 'More' }))
    expect(await screen.findByRole('link', { name: /Staff/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Business settings/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Branches/ })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: /Staff/ }))
    expect(await screen.findByText('Bola Ade')).toBeInTheDocument()
    expect(screen.queryByText('Ada Eze')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Add staff' })).not.toBeInTheDocument()
  })

  it('cannot open the business settings', async () => {
    const test = await signedInStaff('kemi')
    renderApp({ path: '/owner/settings', api: test.api })
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this" }),
    ).toBeInTheDocument()
  })
})

describe('inventory staff', () => {
  it('land on items, and can restock and count but not edit or sell', async () => {
    const test = await signedInStaff('femi')
    renderApp({ path: '/', api: test.api })
    expect(await screen.findByRole('heading', { name: 'Items' })).toBeInTheDocument()
    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]!
    expect(within(nav).queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Reports' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Add item/ })).not.toBeInTheDocument()

    await userEvent.click(await screen.findByRole('link', { name: /Bar soap/ }))
    expect(await screen.findByRole('link', { name: /Adjust/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Restock/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Edit/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument()
    expect(screen.queryByText('Cost price')).not.toBeInTheDocument()
  })

  it('cannot open New order', async () => {
    const test = await signedInStaff('femi')
    renderApp({ path: '/owner/new-order', api: test.api })
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this" }),
    ).toBeInTheDocument()
  })
})

describe('the owner', () => {
  it("changes a staff member's role and branches", async () => {
    const test = await signedInTestApi('owner')
    const ada = (await test.api.staff.list()).find((member) => member.username === 'ada')!
    renderApp({ path: `/owner/staff/${ada.id}`, api: test.api })

    await userEvent.click(await screen.findByRole('radio', { name: /Viewer/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Lekki' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save role and branches' }))

    await waitFor(async () => {
      const updated = (await test.api.staff.list()).find((member) => member.id === ada.id)!
      expect(updated.staffRole).toBe('viewer')
      expect(updated.branchIds).toHaveLength(2)
    })
  })
})
