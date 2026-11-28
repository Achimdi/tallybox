import { describe, expect, it } from 'vitest'
import {
  isOfflineRef,
  OFFLINE_MAX_AGE_DAYS,
  offlineRef,
  offlineSaleTime,
  validOfflineLines,
} from './offline'

describe('offline codes', () => {
  it('makes a short code from the device and its own count', () => {
    const ref = offlineRef('9f3c2a10-1111-4222-8333-444455556666', 3)
    expect(ref).toMatch(/^OFF-[2-9A-HJ-NP-Z]{4}-0003$/)
    expect(isOfflineRef(ref)).toBe(true)
    // The same device always has the same tag; another device a different one.
    expect(offlineRef('9f3c2a10-1111-4222-8333-444455556666', 12345).slice(0, 9)).toBe(
      ref.slice(0, 9),
    )
    expect(offlineRef('00000000-1111-4222-8333-444455556666', 3)).not.toBe(ref)
  })

  it('refuses anything that is not one', () => {
    expect(isOfflineRef('OFF-K7QM-12')).toBe(false)
    expect(isOfflineRef('OFF-K0QM-0012')).toBe(false) // no 0, O, 1 or I
    expect(isOfflineRef('#0012')).toBe(false)
  })
})

describe('when an offline sale is recorded', () => {
  const now = new Date('2026-11-28T12:00:00Z')

  it('keeps its own time', () => {
    expect(offlineSaleTime('2026-11-28T09:30:00Z', now)).toEqual({
      at: new Date('2026-11-28T09:30:00Z'),
      clockAdjusted: false,
    })
  })

  it('corrects a phone clock that was ahead, and says so', () => {
    expect(offlineSaleTime('2026-11-28T12:03:00Z', now)?.clockAdjusted).toBe(false)
    expect(offlineSaleTime('2026-11-29T08:00:00Z', now)).toEqual({ at: now, clockAdjusted: true })
  })

  it('refuses a time it cannot read, or a sale that is far too old', () => {
    expect(offlineSaleTime('yesterday', now)).toBeNull()
    const old = new Date(now.getTime() - (OFFLINE_MAX_AGE_DAYS + 1) * 86_400_000).toISOString()
    expect(offlineSaleTime(old, now)).toBeNull()
  })
})

describe('offline sale lines', () => {
  const line = { itemId: 'coke', name: 'Coke 300ml', quantity: 2, unitPrice: 50000 }

  it('accepts what a receipt says', () => {
    expect(validOfflineLines([line, { ...line, itemId: 'fanta', unitPrice: 0 }])).toBe(true)
  })

  it('refuses empty carts, repeats, bad quantities, prices and names', () => {
    expect(validOfflineLines([])).toBe(false)
    expect(validOfflineLines([line, line])).toBe(false)
    expect(validOfflineLines([{ ...line, quantity: 0 }])).toBe(false)
    expect(validOfflineLines([{ ...line, quantity: 1.5 }])).toBe(false)
    expect(validOfflineLines([{ ...line, unitPrice: -1 }])).toBe(false)
    expect(validOfflineLines([{ ...line, unitPrice: 10.5 }])).toBe(false)
    expect(validOfflineLines([{ ...line, name: '  ' }])).toBe(false)
  })
})
