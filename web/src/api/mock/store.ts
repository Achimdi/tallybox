import type { BusinessStatus } from '@/domain/access'
import type { StoredCodeStatus } from '@/domain/activationCodes'
import type { PaymentMethod } from '@/domain/orders'
import type { MovementType } from '@/domain/stock'
import type { RateCounters } from '@/domain/rateLimit'
import type { WatermarkSettings } from '@/domain/receiptWatermark'
import type { OfflineFlag } from '@/domain/offline'
import type { StaffRole } from '@/domain/permissions'

/**
 * The mock's "database": one JSON document kept in this browser.
 *
 * Every operation reads the latest copy, changes it and writes it back, so two
 * tabs of the same browser share one demo (the developer can suspend a business
 * in one tab and see the owner's tab react on focus).
 */

export const STORAGE_KEY = 'tb.demo.v1'
// Bump when the shape changes: older demo data in a browser is then replaced by the new seed.
const VERSION = 8

export interface MockBusiness {
  id: string
  name: string
  businessCode: string
  status: BusinessStatus
  ownerId: string | null
  plan: 'standard'
  subscriptionStatus: 'active'
  /** End of the granted access period. Null means open-ended. */
  accessEndsAt: string | null
  currencyCode: string
  timezone: string
  phone: string | null
  address: string | null
  createdAt: string
  suspendedAt: string | null
  suspendedReason: string | null
  /** The last order number used. Each new order takes the next one. */
  orderCounter: number
  receiptFooter: string | null
  defaultLowStockLevel: number
  /** A small image as a data URL (demo only). */
  logoUrl: string | null
  /** Missing in demo data saved before watermarks existed: the Tallybox default. */
  watermark?: WatermarkSettings
  /** More than one branch: switched on by the developer, up to maxBranches open. */
  branchesEnabled: boolean
  maxBranches: number
}

/** A location of a business. Closed, never deleted. */
export interface MockBranch {
  id: string
  businessId: string
  name: string
  code: string
  address: string | null
  phone: string | null
  /** Exactly one per business, always open. */
  isDefault: boolean
  active: boolean
  createdAt: string
  /** When it was closed (missing or null while open). */
  closedAt?: string | null
}

/**
 * Stock of one item (or one supply) at one branch: the only place quantities
 * live. A missing row means 0.
 */
export interface MockBranchStock {
  branchId: string
  businessId: string
  /** Exactly one of itemId and supplyId is set. */
  itemId: string | null
  supplyId: string | null
  quantity: number
  /** This branch's own low-stock level. Null: the item's (or supply's). */
  lowStockLevel: number | null
}

export interface MockUser {
  id: string
  role: 'super_admin' | 'owner' | 'staff'
  businessId: string | null
  /** Owners and the developer. Lowercase. */
  email: string | null
  /** Staff. Lowercase, unique within the business. */
  username: string | null
  displayName: string
  active: boolean
  /** Salted SHA-256: the password itself is never stored, even in the demo. */
  passwordSalt: string
  passwordHash: string
  createdAt: string
  createdBy: string | null
  lastLoginAt: string | null
  /** Staff only (missing: sales staff). */
  staffRole?: StaffRole
  /** When the staff role last changed. */
  staffRoleChangedAt?: string | null
}

/** Where a staff member works: ended rows are kept as history. */
export interface MockStaffBranch {
  id: string
  businessId: string
  profileId: string
  branchId: string
  startedAt: string
  endedAt: string | null
  assignedBy: string | null
}

export interface MockActivationCode {
  id: string
  codeHash: string
  ownerEmail: string
  note: string | null
  status: StoredCodeStatus
  createdAt: string
  redeemBy: string
  accessDays: number | null
  usedAt: string | null
  usedByBusinessId: string | null
  revokedAt: string | null
  createdBy: string | null
}

export interface MockItem {
  id: string
  businessId: string
  name: string
  category: string | null
  unit: string | null
  price: number
  /** Count this item's own stock. When false, its branch stock is kept but not used. */
  tracksOwnStock: boolean
  lowStockLevel: number
  active: boolean
  createdAt: string
  updatedAt: string
  /** Deleted after being sold: kept for the records, gone from every list. */
  removedAt?: string | null
}

/** An item as the seed builds it: with the stock it ends with, then placed at the main branch. */
export interface SeedItem extends MockItem {
  quantity: number
}

/** A shared supply: packaging or materials used by several items (bottles, caps…). */
export interface MockSupply {
  id: string
  businessId: string
  name: string
  unit: string | null
  lowStockLevel: number
  active: boolean
  createdAt: string
  updatedAt: string
  /** Deleted after being sold: kept for the records, gone from every list. */
  removedAt?: string | null
}

export interface SeedSupply extends MockSupply {
  quantity: number
}

/** Kept apart, like item costs: only owners may read them. */
export interface MockSupplyCost {
  supplyId: string
  businessId: string
  costPrice: number
}

/** One supply an item uses per unit sold. */
export interface MockItemSupply {
  itemId: string
  supplyId: string
  businessId: string
  unitsPerSale: number
}

/** A permanent record of a change to how an item counts stock. */
export interface MockStockModeChange {
  id: string
  businessId: string
  itemId: string
  changedBy: string
  changedByName: string
  changedAt: string
  before: { tracksOwnStock: boolean; supplies: { supplyId: string; unitsPerSale: number }[] }
  after: { tracksOwnStock: boolean; supplies: { supplyId: string; unitsPerSale: number }[] }
}

/** Kept apart from items: only owners may ever read cost prices. */
export interface MockItemCost {
  itemId: string
  businessId: string
  costPrice: number
}

export type { MovementType }

/** The stock ledger. Append-only: rows are never changed or removed. */
export interface MockStockMovement {
  id: string
  businessId: string
  branchId: string
  /** Exactly one of itemId and supplyId is set. */
  itemId: string | null
  supplyId: string | null
  /** The item's or supply's name at the time. */
  itemName: string
  /** For supply entries caused by a sale or a void: the item that used the supply. */
  sourceItemId: string | null
  sourceItemName: string | null
  type: MovementType
  delta: number
  quantityBefore: number
  quantityAfter: number
  reason: string | null
  note: string | null
  orderId: string | null
  restockId: string | null
  /** Stock sent to or received from another branch. Missing in data from before transfers. */
  transferId?: string | null
  supplier: string | null
  unitCost: number | null
  createdBy: string | null
  createdByName: string
  dateKey: string
  createdAt: string
}

export interface MockOrderLine {
  itemId: string
  name: string
  unitPrice: number
  quantity: number
  lineTotal: number
}

export interface MockOrder {
  id: string
  businessId: string
  branchId: string
  orderNumber: number
  clientOrderId: string
  staffId: string
  staffName: string
  total: number
  paymentMethod: PaymentMethod
  paymentReference: string | null
  paymentConfirmedBy: string
  paymentConfirmedByName: string
  paymentConfirmedAt: string
  customerName: string | null
  customerPhone: string | null
  note: string | null
  status: 'completed' | 'voided'
  dateKey: string
  createdAt: string
  voidedAt: string | null
  voidedBy: string | null
  voidedByName: string | null
  voidReason: string | null
  lines: MockOrderLine[]
  /** Missing on orders saved before offline selling existed: none. */
  offlineRef?: string | null
  offlineFlags?: OfflineFlag[]
}

/** A hold stores only items and quantities: prices and stock are checked on confirming. */
export interface MockHeldOrder {
  id: string
  businessId: string
  branchId: string
  staffId: string
  staffName: string
  customerName: string | null
  customerPhone: string | null
  note: string | null
  createdAt: string
  updatedAt: string
  lines: { itemId: string; quantity: number }[]
}

/** One delivery. Its lines are the 'restock' stock movements. */
export interface MockRestock {
  id: string
  businessId: string
  branchId: string
  clientId: string
  supplier: string | null
  note: string | null
  receivedOn: string
  createdBy: string
  createdByName: string
  createdAt: string
}

/** One transfer between two branches. Its stock moves are 'transfer_out' and 'transfer_in' entries. */
export interface MockTransfer {
  id: string
  businessId: string
  number: number
  clientId: string
  fromBranchId: string
  toBranchId: string
  status: 'pending' | 'in_transit' | 'received' | 'cancelled'
  note: string | null
  discrepancyNote: string | null
  createdBy: string
  createdByName: string
  createdAt: string
  dispatchedByName: string | null
  dispatchedAt: string | null
  receivedByName: string | null
  receivedAt: string | null
  cancelledByName: string | null
  cancelledAt: string | null
  lines: {
    id: string
    itemId: string | null
    supplyId: string | null
    name: string
    quantityRequested: number
    quantityDispatched: number | null
    quantityReceived: number | null
  }[]
}

export interface MockDb {
  version: typeof VERSION
  businesses: MockBusiness[]
  branches: MockBranch[]
  branchStock: MockBranchStock[]
  users: MockUser[]
  staffBranches: MockStaffBranch[]
  activationCodes: MockActivationCode[]
  items: MockItem[]
  itemCosts: MockItemCost[]
  supplies: MockSupply[]
  supplyCosts: MockSupplyCost[]
  itemSupplies: MockItemSupply[]
  stockModeChanges: MockStockModeChange[]
  stockMovements: MockStockMovement[]
  orders: MockOrder[]
  heldOrders: MockHeldOrder[]
  restocks: MockRestock[]
  transfers: MockTransfer[]
  rateLimits: RateCounters
}

export interface KeyValueStorage {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

/** Plain memory, for tests (and when the browser blocks storage). */
export function memoryStorage(): KeyValueStorage {
  const values = new Map<string, string>()
  return {
    get: (key) => values.get(key) ?? null,
    set: (key, value) => void values.set(key, value),
    remove: (key) => void values.delete(key),
  }
}

/** The browser's localStorage, falling back to memory if it is blocked. */
export function browserStorage(): KeyValueStorage {
  const fallback = memoryStorage()
  const local = (): Storage | null => {
    try {
      return window.localStorage
    } catch {
      return null
    }
  }
  return {
    get: (key) => {
      try {
        return local()?.getItem(key) ?? fallback.get(key)
      } catch {
        return fallback.get(key)
      }
    },
    set: (key, value) => {
      try {
        const storage = local()
        if (storage) storage.setItem(key, value)
        else fallback.set(key, value)
      } catch {
        fallback.set(key, value)
      }
    },
    remove: (key) => {
      try {
        local()?.removeItem(key)
      } catch {
        // Nothing to do.
      }
      fallback.remove(key)
    },
  }
}

export class MockStore {
  private readonly storage: KeyValueStorage
  private readonly createSeed: () => Promise<MockDb>

  constructor(storage: KeyValueStorage, createSeed: () => Promise<MockDb>) {
    this.storage = storage
    this.createSeed = createSeed
  }

  /** The current data, seeding it the first time (or if what is stored is unreadable). */
  async read(): Promise<MockDb> {
    const raw = this.storage.get(STORAGE_KEY)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as MockDb
        if (parsed.version === VERSION) return parsed
      } catch {
        // Unreadable: start again from the seed below.
      }
    }
    const seed = await this.createSeed()
    this.write(seed)
    return seed
  }

  write(db: MockDb): void {
    this.storage.set(STORAGE_KEY, JSON.stringify(db))
  }

  async reset(): Promise<void> {
    this.storage.remove(STORAGE_KEY)
    await this.read()
  }
}

export { VERSION as MOCK_DB_VERSION }
