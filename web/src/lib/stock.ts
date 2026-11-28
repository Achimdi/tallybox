export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock'

/**
 * How an item's stock level should be shown.
 * "Low" means at or below the item's low-stock level, but not zero.
 */
export function stockStatus(quantity: number, lowStockLevel: number): StockStatus {
  if (quantity <= 0) return 'out_of_stock'
  if (quantity <= lowStockLevel) return 'low_stock'
  return 'in_stock'
}

/**
 * An item's stock in words, for lists, cards and chips. Own stock comes first:
 * it is the only thing that can stop a sale ("Out of stock", "Low: 4 left",
 * "24 in stock"). Shared supplies only warn ("Supplies out", "Supplies low: 4",
 * "Supplies for 961"): the item stays on sale whatever they say. Items that
 * count nothing have no status.
 */
export function availabilityLabel(item: {
  available: number | null
  suppliesCover: number | null
  lowStockLevel: number
  /** Word for own stock, like "packs". Default: "in stock". */
  unit?: string
}): { status: StockStatus | null; label: string } {
  const { available, suppliesCover, lowStockLevel } = item
  if (available !== null) {
    const status = stockStatus(available, lowStockLevel)
    if (status === 'out_of_stock') return { status, label: 'Out of stock' }
    if (status === 'low_stock') return { status, label: `Low: ${available} left` }
  }
  if (suppliesCover !== null && suppliesCover <= lowStockLevel) {
    return {
      status: 'low_stock',
      label: suppliesCover === 0 ? 'Supplies out' : `Supplies low: ${suppliesCover}`,
    }
  }
  if (available !== null) {
    return { status: 'in_stock', label: `${available} ${item.unit ?? 'in stock'}` }
  }
  if (suppliesCover !== null) return { status: 'in_stock', label: `Supplies for ${suppliesCover}` }
  return { status: null, label: 'No stock count' }
}
