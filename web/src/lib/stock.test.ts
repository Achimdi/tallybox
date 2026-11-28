import { describe, expect, it } from 'vitest'
import { availabilityLabel, stockStatus } from './stock'

describe('stockStatus', () => {
  it('is out of stock at zero', () => {
    expect(stockStatus(0, 5)).toBe('out_of_stock')
    expect(stockStatus(0, 0)).toBe('out_of_stock')
  })

  it('is low at or below the low-stock level', () => {
    expect(stockStatus(5, 5)).toBe('low_stock')
    expect(stockStatus(1, 5)).toBe('low_stock')
  })

  it('is in stock above the low-stock level', () => {
    expect(stockStatus(6, 5)).toBe('in_stock')
    expect(stockStatus(1, 0)).toBe('in_stock')
  })
})

describe('availabilityLabel', () => {
  const label = (available: number | null, suppliesCover: number | null, lowStockLevel = 5) =>
    availabilityLabel({ available, suppliesCover, lowStockLevel })

  it('puts own stock first: only it can stop a sale', () => {
    expect(label(0, 500)).toEqual({ status: 'out_of_stock', label: 'Out of stock' })
    expect(label(3, 0)).toEqual({ status: 'low_stock', label: 'Low: 3 left' })
    expect(label(24, null)).toEqual({ status: 'in_stock', label: '24 in stock' })
    expect(
      availabilityLabel({ available: 24, suppliesCover: null, lowStockLevel: 5, unit: 'packs' }),
    ).toEqual({ status: 'in_stock', label: '24 packs' })
  })

  it('warns about shared supplies without making the item unsellable', () => {
    expect(label(null, 0)).toEqual({ status: 'low_stock', label: 'Supplies out' })
    expect(label(null, 4)).toEqual({ status: 'low_stock', label: 'Supplies low: 4' })
    expect(label(200, 0)).toEqual({ status: 'low_stock', label: 'Supplies out' })
    expect(label(null, 961)).toEqual({ status: 'in_stock', label: 'Supplies for 961' })
  })

  it('has no status for items that count nothing', () => {
    expect(label(null, null)).toEqual({ status: null, label: 'No stock count' })
  })
})
