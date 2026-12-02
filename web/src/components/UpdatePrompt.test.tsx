import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UpdatePrompt } from './UpdatePrompt'

// A service worker is installed and waiting, as the browser reports it.
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [true, () => undefined],
    offlineReady: [false, () => undefined],
    updateServiceWorker: () => Promise.resolve(),
  }),
}))

function openedBy(controller: object | null) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { controller },
  })
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('UpdatePrompt', () => {
  it('offers the new version to a page an installed copy of the app opened', () => {
    openedBy({})
    render(<UpdatePrompt />)
    expect(screen.getByText('New version available')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument()
  })

  it('stays quiet while the app is installed for the first time', () => {
    openedBy(null)
    render(<UpdatePrompt />)
    expect(screen.queryByText('New version available')).not.toBeInTheDocument()
  })
})
