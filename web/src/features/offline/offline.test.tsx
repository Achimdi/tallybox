import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Item, Supply, TallyboxApi } from '@/api/types'
import { isOfflineRef } from '@/domain/offline'
import { AppError } from '@/lib/errors'
import { signedInTestApi } from '@/test/mockApi'
import { renderApp } from '@/test/render'
import {
  addPendingSale,
  clearOffline,
  markSent,
  nextOfflineRef,
  readOffline,
  type PendingSale,
} from './offlineStore'
import { afterPendingSales } from './useSellingData'

/** Pretends the phone lost (or found) its connection. */
function setOnline(online: boolean) {
  vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(online)
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

const water: Item = {
  id: 'water',
  name: 'Water',
  category: null,
  unit: null,
  price: 20000,
  tracksOwnStock: true,
  quantity: 10,
  supplies: [],
  available: 10,
  suppliesCover: null,
  lowStockLevel: 2,
  active: true,
}
const coke: Item = {
  ...water,
  id: 'coke',
  name: 'Coke',
  tracksOwnStock: false,
  quantity: 0,
  supplies: [{ supplyId: 'bottle', name: 'Bottle', unit: 'bottle', unitsPerSale: 1 }],
  available: null,
  suppliesCover: 4,
}
const bottle: Supply = {
  id: 'bottle',
  name: 'Bottle',
  unit: 'bottle',
  quantity: 4,
  lowStockLevel: 1,
  active: true,
  usedBy: [],
}

function pending(lines: PendingSale['input']['lines']): PendingSale {
  return {
    input: {
      clientOrderId: crypto.randomUUID(),
      offlineRef: 'OFF-K7QM-0001',
      soldAt: new Date().toISOString(),
      lines,
      paymentMethod: 'cash',
      paymentReference: '',
      customerName: '',
      customerPhone: '',
      note: '',
    },
    staffName: 'Ada',
    total: 0,
    status: 'waiting',
    problem: null,
  }
}

describe('stock after sales kept on the phone', () => {
  it('takes them off own stock and supplies, never below 0', () => {
    const { items, supplies } = afterPendingSales(
      [water, coke],
      [bottle],
      [
        pending([{ itemId: 'water', name: 'Water', quantity: 3, unitPrice: 20000 }]),
        pending([{ itemId: 'coke', name: 'Coke', quantity: 6, unitPrice: 50000 }]),
      ],
    )
    expect(items.find((item) => item.id === 'water')).toMatchObject({ quantity: 7, available: 7 })
    expect(items.find((item) => item.id === 'coke')).toMatchObject({
      available: null,
      suppliesCover: 0,
    })
    expect(supplies[0]?.quantity).toBe(0)
  })

  it('changes nothing when there are none', () => {
    expect(afterPendingSales([water], [bottle], []).items).toEqual([water])
  })
})

describe('what the phone keeps', () => {
  beforeEach(() => clearOffline('someone'))

  it('keeps a sale until it is sent, then remembers its number', () => {
    const sale = pending([{ itemId: 'water', name: 'Water', quantity: 1, unitPrice: 20000 }])
    expect(addPendingSale('someone', sale)).toBe(true)
    // Keeping the same sale twice keeps it once.
    expect(addPendingSale('someone', sale)).toBe(true)
    expect(readOffline('someone').pending).toHaveLength(1)

    markSent('someone', sale.input.clientOrderId, { orderId: 'order-1', orderNumber: 49 })
    expect(readOffline('someone')).toMatchObject({
      pending: [],
      sent: [
        { clientOrderId: sale.input.clientOrderId, orderNumber: 49, offlineRef: 'OFF-K7QM-0001' },
      ],
    })
  })

  it('gives each offline sale on this phone the next code', () => {
    const first = nextOfflineRef()
    const second = nextOfflineRef()
    expect(isOfflineRef(first) && isOfflineRef(second)).toBe(true)
    expect(Number(second.slice(-4))).toBe(Number(first.slice(-4)) + 1)
    expect(second.slice(0, 8)).toBe(first.slice(0, 8))
  })
})

describe('selling offline', () => {
  it('keeps the sale on the phone with its code and receipt, then sends it once online', async () => {
    const test = await signedInTestApi('staff')
    const session = await test.api.auth.getSession()
    if (session?.kind !== 'user') throw new Error('not signed in')
    clearOffline(session.user.id)
    const before = (await test.api.orders.listMine()).length
    const [item] = (await test.api.items.list()).filter((one) => one.quantity > 2)
    renderApp({ path: '/staff/new-order', api: test.api })

    const add = await screen.findByRole('button', { name: new RegExp(`^Add ${item!.name}`) })
    setOnline(false)
    expect(await screen.findByText(/You can keep selling/)).toBeInTheDocument()

    await userEvent.click(add)
    await userEvent.click(screen.getByRole('button', { name: /View cart/ }))
    const cart = await screen.findByRole('dialog', { name: 'Cart' })
    await userEvent.click(within(cart).getByRole('radio', { name: 'Cash' }))
    await userEvent.click(within(cart).getByRole('checkbox', { name: /Payment received/ }))
    await userEvent.click(within(cart).getByRole('button', { name: 'Confirm order' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/kept on this phone/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm order' }))

    // Kept here, with its code: nothing recorded yet.
    expect(
      await screen.findByRole('heading', { level: 1, name: /^Sale OFF-.+ kept on this phone$/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'PDF' })).toBeInTheDocument()
    expect(readOffline(session.user.id).pending).toHaveLength(1)
    expect(await test.api.orders.listMine()).toHaveLength(before)

    // Signing out now asks first.
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    const ask = await screen.findByRole('alertdialog', { name: /Sign out with sales not sent/ })
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }))

    // Back online: it is sent, gets its number, and the page shows the order.
    setOnline(true)
    expect(
      await screen.findByRole('heading', { level: 1, name: /^Order #\d{4} confirmed$/ }),
    ).toBeInTheDocument()
    await waitFor(() => expect(readOffline(session.user.id).pending).toHaveLength(0))
    const mine = await test.api.orders.listMine()
    expect(mine).toHaveLength(before + 1)
    expect(isOfflineRef(mine[0]?.offlineRef)).toBe(true)
  })

  it('starts signed in when the phone is offline on opening, so selling can go on', async () => {
    const test = await signedInTestApi('staff')
    const session = await test.api.auth.getSession()
    if (session?.kind !== 'user') throw new Error('not signed in')
    // Remembered from the last time this phone was online.
    window.localStorage.setItem('tb.session.user', JSON.stringify(session.user))
    const offlineApi: TallyboxApi = {
      ...test.api,
      auth: {
        ...test.api.auth,
        getSession: () => Promise.reject(new AppError('offline')),
      },
    }
    renderApp({ path: '/staff/new-order', api: offlineApi })
    expect(await screen.findByRole('heading', { level: 1, name: 'New order' })).toBeInTheDocument()
    window.localStorage.removeItem('tb.session.user')
  })
})
