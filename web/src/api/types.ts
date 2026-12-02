/**
 * TallyboxApi: the ONE way screens get and change data.
 *
 * No component talks to a data source directly. There are two implementations:
 *   - mock:     demo data kept in this browser, enforcing the real rules
 *   - supabase: the real backend
 * `VITE_DATA_SOURCE` picks one. Both must pass the same contract tests
 * (src/api/contract), so swapping them changes nothing the screens can see.
 *
 * Rules for every method:
 *   - It acts as the person who is signed in (like a real server would).
 *   - It fails only with an AppError carrying a known code (src/lib/errors.ts).
 *   - Dates are ISO strings. Money is whole minor units.
 */

import type { AccessFilter, BusinessStatus } from '@/domain/access'
import type { CodeStatus } from '@/domain/activationCodes'
import type { OfflineFlag, OfflineLine } from '@/domain/offline'
import type { StaffRole } from '@/domain/permissions'
import type { CartLine, PaymentMethod } from '@/domain/orders'
import type { WatermarkKind, WatermarkSettings } from '@/domain/receiptWatermark'
import type { DaySummary, ItemSales } from '@/domain/reports'
import type { ReportRange, SalesReport } from '@/domain/salesReport'
import type { AdjustReason, MovementType, RestockLine } from '@/domain/stock'
import type { SupplyUse } from '@/domain/supplies'
import type { LineQuantity, TransferLineInput, TransferStatus } from '@/domain/transfers'

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export type Role = 'super_admin' | 'owner' | 'staff'

export interface SessionUser {
  id: string
  role: Role
  displayName: string
  /** Owners and the developer sign in with email. */
  email: string | null
  /** Staff sign in with a username. */
  username: string | null
  /** Staff only: what they may do, at the branches they work at. Null for owners and the developer. */
  staffRole: StaffRole | null
  /** Everything below is null for the developer, who belongs to no business. */
  businessId: string | null
  businessName: string | null
  businessCode: string | null
  currencyCode: string | null
  timezone: string | null
  /** When the business's access period ends. Null means open-ended. */
  accessEndsAt: string | null
}

/**
 * Why someone with a correct password is not let in.
 * - suspended:    the developer suspended the business
 * - access_ended: the business's access period (plus grace) has run out
 * - disabled:     the owner turned this account off
 * - no_profile:   the account belongs to no business
 */
export type BlockedReason = 'suspended' | 'access_ended' | 'disabled' | 'no_profile'

export interface BlockedNotice {
  reason: BlockedReason
  businessName: string | null
  /** For access_ended: when access ended. */
  accessEndedAt: string | null
}

export type SessionResult =
  { kind: 'user'; user: SessionUser } | { kind: 'blocked'; notice: BlockedNotice }

export type SignInInput =
  | { portal: 'owner'; email: string; password: string; captchaToken?: string | undefined }
  | {
      portal: 'staff'
      businessCode: string
      username: string
      password: string
      captchaToken?: string | undefined
    }

export interface AuthApi {
  /**
   * Signs in. Returns the user, or a blocked notice (and stays signed out) for
   * a suspended business, ended access or a turned-off account. Throws
   * invalid_credentials, wrong_portal, rate_limited...
   */
  signIn(input: SignInInput): Promise<SessionResult>
  /** Who is signed in right now, re-checked live. Null when nobody is. */
  getSession(): Promise<SessionResult | null>
  signOut(): Promise<void>
  /** For the signed-in person. Throws wrong_password or weak_password. */
  changePassword(input: { currentPassword: string; newPassword: string }): Promise<void>
  /**
   * An owner who forgot their password gets a one-time link from Tallybox
   * (the developer portal makes it), ending in ?token=... Using the token
   * signs them in for that one purpose and says who it is for. Call it only
   * when the person asks to continue: link previews open links too, and must
   * not use the token up. Throws reset_link_invalid (expired, used or wrong).
   */
  openPasswordResetLink(token: string): Promise<{ email: string }>
  /** Sets the new password after opening a link, once. Throws weak_password or reset_link_invalid. */
  completePasswordReset(input: { newPassword: string }): Promise<void>
}

// ---------------------------------------------------------------------------
// Registration (public)
// ---------------------------------------------------------------------------

export interface RegistrationInput {
  businessName: string
  businessCode: string
  ownerName: string
  email: string
  password: string
  phone: string
  activationCode: string
  /** The browser's timezone, as a first setting. */
  timezone: string
  captchaToken?: string | undefined
}

export interface RegistrationApi {
  isBusinessCodeAvailable(businessCode: string): Promise<boolean>
  /** Creates the business and its owner. Throws a field-specific code when refused. */
  registerBusiness(input: RegistrationInput): Promise<{ businessCode: string }>
}

// ---------------------------------------------------------------------------
// Branches: the business's locations. Stock, sales and holds belong to one.
// ---------------------------------------------------------------------------

export interface Branch {
  id: string
  name: string
  /** A short code, unique in the business: "lekki". */
  code: string
  address: string | null
  phone: string | null
  /** The main branch: anything saved without a branch belongs to it. Always open. */
  isDefault: boolean
  /** False means closed: its records stay, but nothing new happens there. */
  active: boolean
}

export interface BranchInput {
  /** Chosen by the app for a new branch, so saving twice never adds two. */
  branchId: string
  name: string
  code: string
  address: string
  phone: string
}

/**
 * Wherever a method takes an optional branchId, leaving it out (or null) means
 * the main branch, except for reports, where it means every branch together.
 */
export interface BranchesApi {
  /** Owners see every branch; staff see open ones. The main branch first, then by name. */
  list(): Promise<Branch[]>
  /**
   * Owner only. Refused with branches_not_enabled until Tallybox switches
   * branches on, branch_limit when the limit of open branches is reached, and
   * branch_name_taken or branch_code_taken.
   */
  create(input: BranchInput): Promise<Branch>
  /** Owner only. */
  update(input: BranchInput): Promise<Branch>
  /**
   * Owner only. Closing keeps every record; the main branch can't be closed
   * (branch_is_default). Opening one again needs a free slot (branch_limit).
   */
  setActive(input: { branchId: string; active: boolean }): Promise<Branch>
  /** Owner only. Makes an open branch the main branch (branch_inactive if closed). */
  setDefault(branchId: string): Promise<void>
}

// ---------------------------------------------------------------------------
// Items (read by staff and owners; cost prices are owner-only)
// ---------------------------------------------------------------------------

export interface Item {
  id: string
  name: string
  category: string | null
  unit: string | null
  /** Selling price in minor units. */
  price: number
  /** False when the item doesn't count its own stock (it may use shared supplies, or nothing). */
  tracksOwnStock: boolean
  /** Own stock on hand at the branch asked about. Only meaningful when tracksOwnStock is true. */
  quantity: number
  /** Shared supplies each unit sold uses, for example 1 bottle and 1 cap. */
  supplies: ItemSupplyUse[]
  /**
   * How many can be sold now: the item's own stock. Shared supplies never limit
   * a sale. Null when nothing limits it (it doesn't count its own stock).
   */
  available: number | null
  /**
   * How many sales its shared supplies cover: the lowest of each supply ÷ units
   * per sale. For warnings only. Null when it uses no supplies.
   */
  suppliesCover: number | null
  lowStockLevel: number
  /** False means archived: not sold, hidden from staff. */
  active: boolean
}

export interface ItemSupplyUse {
  supplyId: string
  /** The supply's name, for showing. */
  name: string
  unit: string | null
  unitsPerSale: number
}

export interface ItemInput {
  /** Chosen by the app for a new item, so saving twice never makes two items. */
  itemId: string
  name: string
  category: string
  unit: string
  /** Selling price, minor units. */
  price: number
  /** Owner-only. Null removes it. */
  costPrice: number | null
  /** Null keeps the current level (or uses the business default for a new item). */
  lowStockLevel: number | null
  /** New items only; later changes go through restocks and adjustments. */
  openingQuantity: number
  /** Where a new item's opening count goes. Default: the main branch. */
  openingBranchId?: string | null
  /** Count this item's own stock. On by default. */
  tracksOwnStock: boolean
  /** Shared supplies used per unit sold. Empty means none. Changes apply to new sales only. */
  supplies: SupplyUse[]
}

/** A change to how an item counts stock, kept as a permanent record. */
export interface StockModeChange {
  id: string
  changedAt: string
  changedByName: string
  before: { tracksOwnStock: boolean; supplies: ItemSupplyUse[] }
  after: { tracksOwnStock: boolean; supplies: ItemSupplyUse[] }
}

export interface ItemsApi {
  /**
   * Staff see items on sale. Owners also see archived items. Sorted by name.
   * Quantities, what can be sold and low-stock levels are those of the branch
   * (the main branch when none is given).
   */
  list(branchId?: string | null): Promise<Item[]>
  /** Owner only: cost prices by item id. Items without one are left out. */
  costs(): Promise<Record<string, number>>
  /** Owner only. Creates or edits. Never changes quantity, except the opening count of a new item. */
  upsert(input: ItemInput): Promise<Item>
  /** Owner only. Hides an item from selling and from staff. Its history stays. */
  archive(itemId: string): Promise<void>
  restore(itemId: string): Promise<void>
  /** Owner only. Every change to how the item counts stock, newest first. */
  stockModeChanges(itemId: string): Promise<StockModeChange[]>
  /**
   * Owner only, for an archived item. Never sold: deleted completely, with its
   * stock, cost and stock entries ('deleted'). Sold before: gone from every
   * list for good, its past sales kept, any stock left counted down to 0
   * ('removed'). Refused with archive_first while on sale and in_held_order
   * while a hold has it.
   */
  delete(itemId: string): Promise<{ outcome: DeleteOutcome }>
  /**
   * Owner only: renames a category on every item that has it (merging it into
   * a category of that name); an empty name removes it, leaving those items
   * with none. Returns how many items changed; not_found if none has it.
   */
  renameCategory(input: { from: string; to: string }): Promise<{ changed: number }>
}

/** What deleting did: gone completely, or (sold before) gone from every list. */
export type DeleteOutcome = 'deleted' | 'removed'

// ---------------------------------------------------------------------------
// Shared supplies: stock counted by packaging or materials (bottles, caps…)
// ---------------------------------------------------------------------------

export interface Supply {
  id: string
  name: string
  unit: string | null
  quantity: number
  lowStockLevel: number
  /** False means archived. */
  active: boolean
  /** Items on sale that use this supply. */
  usedBy: { itemId: string; name: string; unitsPerSale: number }[]
}

export interface SupplyInput {
  /** Chosen by the app for a new supply, so saving twice never makes two. */
  supplyId: string
  name: string
  unit: string
  /** Owner-only. Null removes it. */
  costPrice: number | null
  /** Null keeps the current level (or uses the business default for a new supply). */
  lowStockLevel: number | null
  /** New supplies only. */
  openingQuantity: number
  /** Where a new supply's opening count goes. Default: the main branch. */
  openingBranchId?: string | null
}

export interface SuppliesApi {
  /**
   * Staff see supplies on sale (to know what can be sold), never costs. Owners
   * also see archived ones. Quantities are those of the branch (the main
   * branch when none is given).
   */
  list(branchId?: string | null): Promise<Supply[]>
  /** Owner only: cost prices by supply id. */
  costs(): Promise<Record<string, number>>
  /** Owner only. */
  upsert(input: SupplyInput): Promise<Supply>
  /** Owner only. Refused with supply_in_use while an item on sale uses it. */
  archive(supplyId: string): Promise<void>
  restore(supplyId: string): Promise<void>
  /**
   * Owner only, for an archived supply: as for items ('deleted' if no sale
   * ever used it, otherwise 'removed'). Refused with archive_first, and
   * supply_in_use while any item (archived too) uses it.
   */
  delete(supplyId: string): Promise<{ outcome: DeleteOutcome }>
}

// ---------------------------------------------------------------------------
// Stock (owner only)
// ---------------------------------------------------------------------------

export interface StockMovement {
  id: string
  /** Where it happened. */
  branchId: string
  /** Exactly one of itemId and supplyId is set. */
  itemId: string | null
  supplyId: string | null
  /** The item's or the supply's name. */
  itemName: string
  /** For a supply used by a sale (or returned by a void): the item that used it. */
  sourceItemId: string | null
  sourceItemName: string | null
  type: MovementType
  /** Positive adds stock, negative removes it. */
  delta: number
  quantityBefore: number
  quantityAfter: number
  reason: AdjustReason | null
  note: string | null
  orderId: string | null
  orderNumber: number | null
  restockId: string | null
  /** For stock sent to or received from another branch: the transfer. */
  transferId: string | null
  transferNumber: number | null
  supplier: string | null
  unitCost: number | null
  createdById: string | null
  createdByName: string
  dateKey: string
  createdAt: string
}

export interface MovementFilter {
  branchId?: string
  itemId?: string
  supplyId?: string
  type?: MovementType
  /** Business days, "YYYY-MM-DD", inclusive. */
  from?: string
  to?: string
  userId?: string
  offset?: number
  limit?: number
}

export interface Page<Row> {
  rows: Row[]
  /** How many match the filter in total. */
  total: number
}

export interface RestockInput {
  /** Chosen by the app once per delivery form: saving twice never adds stock twice. */
  clientId: string
  /** The business day it arrived, "YYYY-MM-DD". Not in the future. */
  receivedOn: string
  supplier: string
  note: string
  lines: RestockLine[]
  /** Where the delivery arrived. Default: the main branch. */
  branchId?: string | null
}

/** Adjusts an item's own stock or a supply: exactly one of itemId and supplyId. */
export interface AdjustInput {
  itemId?: string
  supplyId?: string
  countedQuantity: number
  /** The quantity shown when counting started. Refused with conflict if stock changed since. */
  expectedQuantity: number
  reason: AdjustReason
  /** Required when the reason is "other". */
  note: string
  /** Where the count was made; expectedQuantity is that branch's. Default: the main branch. */
  branchId?: string | null
}

// ---------------------------------------------------------------------------
// Stock transfers between branches (owners, managers and inventory staff)
// ---------------------------------------------------------------------------

export interface StockTransferLine {
  id: string
  /** Exactly one of itemId and supplyId is set. */
  itemId: string | null
  supplyId: string | null
  /** The item's or supply's name when the transfer was made. */
  name: string
  quantityRequested: number
  /** Null until dispatched. */
  quantityDispatched: number | null
  /** Null until received; what was sent and did not arrive is written off. */
  quantityReceived: number | null
}

export interface StockTransfer {
  id: string
  /** Per business, from 1: shown as TR-0001. */
  number: number
  fromBranchId: string
  toBranchId: string
  status: TransferStatus
  note: string | null
  /** Why less arrived than was sent. */
  discrepancyNote: string | null
  createdById: string | null
  createdByName: string
  createdAt: string
  dispatchedByName: string | null
  dispatchedAt: string | null
  receivedByName: string | null
  receivedAt: string | null
  cancelledByName: string | null
  cancelledAt: string | null
  lines: StockTransferLine[]
}

export interface TransferInput {
  /** Chosen by the app once per form: saving twice never makes two transfers. */
  clientId: string
  fromBranchId: string
  toBranchId: string
  note: string
  lines: TransferLineInput[]
}

export interface TransferFilter {
  /** 'open': pending or in transit. */
  status?: TransferStatus | 'open'
  /** Transfers from or to this branch. */
  branchId?: string
  offset?: number
  limit?: number
}

/** A branch as transfers name it: staff may not see every branch otherwise. */
export interface TransferBranch {
  id: string
  name: string
  active: boolean
  isDefault: boolean
}

export interface TransfersApi {
  /**
   * Every branch of the business by name (closed ones too), the main branch
   * first: to pick where stock goes and to name both ends of a transfer. For
   * owners and staff who may see stock.
   */
  branches(): Promise<TransferBranch[]>
  /**
   * Newest first. Each person sees the transfers from or to the branches whose
   * stock they may see (owners: all).
   */
  list(filter: TransferFilter): Promise<Page<StockTransfer>>
  get(transferId: string): Promise<StockTransfer>
  /**
   * Starts a transfer between two open branches of the business. Nothing moves
   * yet. Needs stock permission at either branch (so a branch can ask for
   * stock); items must count their own stock and be on sale.
   */
  create(input: TransferInput): Promise<StockTransfer>
  /**
   * The sending branch sends it: its stock goes down now. Each line may send
   * less than was asked for, never more (all of it when no lines are given).
   * Refused with insufficient_stock (details.problems) when the branch has
   * too little. Sending one already sent changes nothing.
   */
  dispatch(input: { transferId: string; lines?: LineQuantity[] }): Promise<StockTransfer>
  /**
   * The receiving branch counts what arrived: its stock goes up by that. Less
   * than was sent needs an explanation; the rest is written off as lost.
   * Receiving one already received changes nothing.
   */
  receive(input: {
    transferId: string
    lines: LineQuantity[]
    discrepancyNote: string
  }): Promise<StockTransfer>
  /** Only before it is dispatched (transfer_dispatched after). */
  cancel(transferId: string): Promise<StockTransfer>
}

export interface StockApi {
  restock(input: RestockInput): Promise<{ restockId: string }>
  /** Returns the new quantity. */
  adjust(input: AdjustInput): Promise<{ quantity: number }>
  /** Newest first. */
  movements(filter: MovementFilter): Promise<Page<StockMovement>>
}

// ---------------------------------------------------------------------------
// Reports (owner only)
// ---------------------------------------------------------------------------

export interface Dashboard {
  today: DaySummary
  yesterday: DaySummary
  topItemsToday: ItemSales[]
  /**
   * Items on sale that count their own stock, at or below their low-stock
   * level, emptiest first: at the branch asked about (the main branch for all).
   */
  lowStock: Item[]
  /** Supplies at or below their low-stock level, emptiest first. */
  lowSupplies: Supply[]
}

/** The most orders one CSV export returns. A longer range is cut short and says so. */
export const EXPORT_MAX_ORDERS = 5000

export interface OrderExport {
  /** Oldest first, as a spreadsheet reads. */
  orders: Order[]
  /** True when the range had more than EXPORT_MAX_ORDERS orders. */
  truncated: boolean
}

export interface ReportsApi {
  /** Owner only. One branch, or every branch together when none is given. */
  dashboard(branchId?: string | null): Promise<Dashboard>
  /** Owner only. At most REPORT_MAX_DAYS days. One branch, or all when none is given. */
  summary(range: ReportRange, branchId?: string | null): Promise<SalesReport>
  /** Owner only. Every order in the range, completed and voided, for a CSV file. */
  exportOrders(range: ReportRange, branchId?: string | null): Promise<OrderExport>
}

// ---------------------------------------------------------------------------
// Business settings (everyone in the business reads them; owners change them)
// ---------------------------------------------------------------------------

export interface BusinessSettings {
  id: string
  name: string
  businessCode: string
  currencyCode: string
  timezone: string
  address: string | null
  phone: string | null
  receiptFooter: string | null
  defaultLowStockLevel: number
  /** A small image (data URL) in demo mode; a stored file on Supabase. */
  logoUrl: string | null
  /** The faint mark behind receipts: Tallybox by default, the owner's own, or none. */
  watermark: WatermarkSettings
  accessEndsAt: string | null
  /** Whether Tallybox has switched on more than one branch, and how many may be open. */
  branchesEnabled: boolean
  maxBranches: number
}

export interface BusinessSettingsInput {
  name: string
  currencyCode: string
  timezone: string
  address: string
  phone: string
  receiptFooter: string
  defaultLowStockLevel: number
  /** Leave out to keep the current logo; null removes it; a data URL sets a new one. */
  logo?: string | null
  /** Text is the owner's own watermark words ('' for none); see domain/receiptWatermark. */
  watermark: { kind: WatermarkKind; text: string; useLogo: boolean }
}

export interface BusinessApi {
  get(): Promise<BusinessSettings>
  update(input: BusinessSettingsInput): Promise<BusinessSettings>
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export type OrderStatus = 'completed' | 'voided'

export interface OrderLine {
  itemId: string
  /** Snapshot when the order was confirmed. */
  name: string
  unitPrice: number
  quantity: number
  lineTotal: number
}

export interface Order {
  id: string
  orderNumber: number
  /** Where it was sold. */
  branchId: string
  status: OrderStatus
  staffId: string
  staffName: string
  /** Minor units. */
  total: number
  paymentMethod: PaymentMethod
  paymentReference: string | null
  paymentConfirmedByName: string
  paymentConfirmedAt: string
  customerName: string | null
  customerPhone: string | null
  note: string | null
  /** The business's own calendar day, "YYYY-MM-DD". */
  dateKey: string
  createdAt: string
  voidedAt: string | null
  voidedByName: string | null
  voidReason: string | null
  lines: OrderLine[]
  /** For a sale made offline: the code on its receipt ("OFF-K7QM-0003"). Null otherwise. */
  offlineRef: string | null
  /** For a sale made offline: what the owner should know about it. */
  offlineFlags: OfflineFlag[]
}

export interface CreateOrderInput {
  /** Chosen by the app once per cart: confirming twice with it never makes two orders. */
  clientOrderId: string
  lines: CartLine[]
  paymentMethod: PaymentMethod
  paymentReference: string
  /** Must be true: ticked only after checking the money has really arrived. */
  paymentConfirmed: boolean
  customerName: string
  customerPhone: string
  note: string
  /** The held order this came from, which is removed in the same step. */
  heldOrderId?: string | null
  /** Where it is sold; its stock is taken there. Default: the main branch. */
  branchId?: string | null
}

/**
 * A sale made offline, sent when the connection is back. It already happened
 * and was paid for, so it is never refused over stock (counts stop at 0 and
 * the order is flagged); it keeps the time, names and prices on its receipt.
 */
export interface OfflineOrderInput {
  /** Chosen on the phone: sending it twice never makes two orders. */
  clientOrderId: string
  /** The code on its receipt. */
  offlineRef: string
  /** When it was made, by the phone's clock (ISO). */
  soldAt: string
  lines: OfflineLine[]
  paymentMethod: PaymentMethod
  paymentReference: string
  customerName: string
  customerPhone: string
  note: string
  /** Where it was sold (it may have closed since). Default: the main branch. */
  branchId?: string | null
}

export interface OrdersApi {
  /**
   * Confirms an order: checks payment was confirmed and stock for every line,
   * takes names and prices from the item list, reduces stock. Shared supplies
   * never refuse a sale: each takes what is counted and stops at 0. Throws
   * payment_not_confirmed, insufficient_stock (details.problems: items whose
   * own stock is short) or item_unavailable (details.names).
   */
  create(input: CreateOrderInput): Promise<Order>
  /**
   * Records a sale made offline (see OfflineOrderInput). Throws validation
   * (unreadable, unknown item, or older than OFFLINE_MAX_AGE_DAYS); access
   * and sign-in errors are the same as for create.
   */
  createOffline(input: OfflineOrderInput): Promise<Order>
  /** Today's orders taken by the signed-in person, newest first. */
  listMine(): Promise<Order[]>
  /** Staff may open only their own orders from today. */
  get(orderId: string): Promise<Order>
  /** Owner only: every order in a date range, newest first, filtered and paged. */
  list(filter: OrderFilter): Promise<Page<Order>>
  /** Owner only. Completed orders only; returns the stock and keeps the order as voided. */
  void(input: { orderId: string; reason: string }): Promise<Order>
}

export interface OrderFilter {
  /** Business days, "YYYY-MM-DD", inclusive. */
  from: string
  to: string
  branchId?: string
  staffId?: string
  status?: OrderStatus
  paymentMethod?: PaymentMethod
  /** An order number, with or without "#". */
  search?: string
  offset?: number
  limit?: number
}

// ---------------------------------------------------------------------------
// Held orders: a cart saved while waiting for payment. Takes no stock.
// ---------------------------------------------------------------------------

export interface HeldOrderLine {
  itemId: string
  quantity: number
  /** Current details of the item, for display. A hold stores only item and quantity. */
  name: string
  unitPrice: number
  /** How many can be sold now at the hold's branch (own stock). Null when nothing limits it. */
  available: number | null
  active: boolean
}

export interface HeldOrder {
  id: string
  /** Where it was made: it is confirmed there. */
  branchId: string
  staffId: string
  staffName: string
  customerName: string | null
  customerPhone: string | null
  note: string | null
  createdAt: string
  updatedAt: string
  lines: HeldOrderLine[]
  /** At today's prices. */
  total: number
}

export interface SaveHeldOrderInput {
  /** Update this hold instead of creating a new one. */
  heldOrderId?: string | null
  lines: CartLine[]
  customerName: string
  customerPhone: string
  note: string
  /** A new hold's branch (an edited hold keeps its own). Default: the main branch. */
  branchId?: string | null
}

export interface HeldOrdersApi {
  /** Staff see their own holds. Owners see everyone's. Newest first. */
  list(): Promise<HeldOrder[]>
  save(input: SaveHeldOrderInput): Promise<HeldOrder>
  /** Staff may discard their own holds; owners any. */
  discard(heldOrderId: string): Promise<void>
}

// ---------------------------------------------------------------------------
// Staff accounts (owner)
// ---------------------------------------------------------------------------

export interface StaffMember {
  id: string
  displayName: string
  username: string
  active: boolean
  createdAt: string
  lastLoginAt: string | null
  /** The same at every branch they work at. */
  staffRole: StaffRole
  /** The branches they work at now (at least one). */
  branchIds: string[]
}

export interface NewStaffInput {
  displayName: string
  username: string
  password: string
  /** Default: sales staff. */
  staffRole?: StaffRole
  /** Default: the main branch. */
  branchIds?: string[]
}

export interface StaffApi {
  /**
   * Owners see every staff member. Managers see the staff who work at their
   * branches (only those they may manage can be changed).
   */
  list(): Promise<StaffMember[]>
  /** Owner only. */
  create(input: NewStaffInput): Promise<StaffMember>
  /**
   * A new temporary password for a staff member who forgot theirs. Owners:
   * anyone on their staff; managers: non-managers who work only at their branches.
   */
  resetPassword(input: { staffId: string; newPassword: string }): Promise<void>
  /**
   * A turned-off account cannot sign in, and is signed out. Never deleted. Who
   * may: as for resetPassword.
   */
  setActive(input: { staffId: string; active: boolean }): Promise<StaffMember>
  /** Owner only. */
  setRole(input: { staffId: string; staffRole: StaffRole }): Promise<StaffMember>
  /** Owner only: the open branches they work at (at least one). Left-out ones end today. */
  setBranches(input: { staffId: string; branchIds: string[] }): Promise<StaffMember>
}

// ---------------------------------------------------------------------------
// Developer portal (super-admin only; everyone else gets not_found)
// ---------------------------------------------------------------------------

export interface AdminBusiness {
  id: string
  name: string
  businessCode: string
  status: BusinessStatus
  accessEndsAt: string | null
  accessFilter: AccessFilter
  createdAt: string
  ownerName: string | null
  ownerEmail: string | null
  staffCount: number
  lastActivityAt: string | null
  suspendedAt: string | null
  suspendedReason: string | null
}

export interface AdminBusinessDetail extends AdminBusiness {
  activeStaffCount: number
  orderCount: number
  orderCountToday: number
  phone: string | null
  timezone: string
  currencyCode: string
  branchesEnabled: boolean
  maxBranches: number
  /** Open branches, the main one included. */
  openBranchCount: number
}

export interface PlatformCounts {
  businesses: number
  suspended: number
  endingSoon: number
  accessEnded: number
  staff: number
  unusedCodes: number
}

export interface AdminActivationCode {
  id: string
  ownerEmail: string
  note: string | null
  status: CodeStatus
  createdAt: string
  redeemBy: string
  /** Access length the business will get. Null means open-ended. */
  accessDays: number | null
  usedAt: string | null
  usedByBusinessName: string | null
}

export interface GenerateCodeInput {
  ownerEmail: string
  note: string
  redeemDays: number
  accessDays: number | null
}

/** The only time the code itself is ever returned. */
export interface GeneratedCode {
  id: string
  code: string
  ownerEmail: string
  redeemBy: string
  accessDays: number | null
}

export interface OwnerResetLink {
  url: string
  expiresAt: string
  ownerEmail: string
  /** True in demo mode: the link only explains itself, it resets nothing. */
  simulated: boolean
}

export interface AdminApi {
  listBusinesses(): Promise<AdminBusiness[]>
  getBusiness(businessId: string): Promise<AdminBusinessDetail>
  platformCounts(): Promise<PlatformCounts>
  /** A suspension needs a reason. */
  setBusinessStatus(input: {
    businessId: string
    status: BusinessStatus
    reason?: string
  }): Promise<void>
  /** Adds days from the later of now and the current end. Null days makes access open-ended. */
  extendAccess(input: {
    businessId: string
    days: number | null
  }): Promise<{ accessEndsAt: string | null }>
  createOwnerResetLink(businessId: string): Promise<OwnerResetLink>
  /** Switches more branches on or off for a business, and sets how many may be open. */
  setBranchLimits(input: {
    businessId: string
    enabled: boolean
    maxBranches: number
  }): Promise<void>
  listActivationCodes(): Promise<AdminActivationCode[]>
  generateActivationCode(input: GenerateCodeInput): Promise<GeneratedCode>
  revokeActivationCode(codeId: string): Promise<void>
}

// ---------------------------------------------------------------------------
// Demo tools (mock only)
// ---------------------------------------------------------------------------

export interface DemoAccount {
  label: string
  portal: 'owner' | 'staff'
  email?: string
  businessCode?: string
  username?: string
  password: string
  /** Shown next to the account, for example "turned off". */
  hint?: string
}

export interface DemoApi {
  accounts: readonly DemoAccount[]
  /** Puts every piece of demo data back to the starting set and signs out. */
  reset(): Promise<void>
}

// ---------------------------------------------------------------------------

export type DataSource = 'mock' | 'supabase'

export interface TallyboxApi {
  readonly source: DataSource
  /** True when sign-in and registration need a Turnstile token. */
  readonly requiresCaptcha: boolean
  auth: AuthApi
  registration: RegistrationApi
  staff: StaffApi
  branches: BranchesApi
  items: ItemsApi
  orders: OrdersApi
  held: HeldOrdersApi
  stock: StockApi
  transfers: TransfersApi
  supplies: SuppliesApi
  reports: ReportsApi
  business: BusinessApi
  admin: AdminApi
  /** Present only for the mock. */
  demo: DemoApi | null
}
