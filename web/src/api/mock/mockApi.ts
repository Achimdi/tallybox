import {
  accessEndFromCode,
  accessFilterFor,
  businessAccessState,
  extendAccessEnd,
  isValidAccessDays,
} from '@/domain/access'
import {
  codeProblem,
  codeStatus,
  hashActivationCode,
  isValidRedeemDays,
  newActivationCode,
  REGISTER_ATTEMPTS_PER_HOUR,
  redeemByFromDays,
} from '@/domain/activationCodes'
import {
  BRANCH_LIMITS,
  canOpenBranch,
  isValidBranchCode,
  isValidMaxBranches,
  normalizeBranchCode,
  sortBranches,
} from '@/domain/branches'
import {
  isStaffRole,
  managerMayManage,
  roleCan,
  type Action,
  type StaffRole,
} from '@/domain/permissions'
import { hitRateLimit, type RateCounters } from '@/domain/rateLimit'
import {
  isValidBusinessCode,
  isLogoDataUrl,
  isValidUsername,
  isWellFormedActivationCode,
  LIMITS,
  normalizeBusinessCode,
  normalizeUsername,
  PASSWORD_MAX,
  PASSWORD_MIN,
} from '@/domain/rules'
import {
  checkOrder,
  isPaymentMethod,
  normalizeCart,
  ORDER_LIMITS,
  type CartLine,
  type StockFacts,
} from '@/domain/orders'
import {
  isOfflineRef,
  OFFLINE_FLAGS,
  offlineSaleTime,
  validOfflineLines,
  type OfflineFlag,
} from '@/domain/offline'
import { cleanWatermark, DEFAULT_WATERMARK } from '@/domain/receiptWatermark'
import { itemSales, lowStockItems, lowSupplies, summarizeDay } from '@/domain/reports'
import { buildSalesReport, inRange, isValidRange, type SupplySaleFact } from '@/domain/salesReport'
import {
  availableToSell,
  suppliesCover,
  supplyDeductions,
  SUPPLY_LIMITS,
  validSupplyUses,
  type SupplyUse,
} from '@/domain/supplies'
import {
  isAdjustReason,
  restockLinesProblem,
  STOCK_LIMITS,
  type MovementType,
} from '@/domain/stock'
import {
  dispatchProblem,
  isOpenTransfer,
  receiveProblem,
  TRANSFER_LIMITS,
  transferLinesProblem,
} from '@/domain/transfers'
import { addDays, dateKey, isDateKey, isValidTimeZone } from '@/lib/dates'
import { deviceId as browserDeviceId } from '@/lib/device'
import { AppError, type AppErrorCode } from '@/lib/errors'
import { EXPORT_MAX_ORDERS } from '../types'
import type {
  AdminBusiness,
  AdminBusinessDetail,
  BlockedNotice,
  Branch,
  BranchInput,
  SessionResult,
  SessionUser,
  StaffMember,
  TallyboxApi,
  BusinessSettings,
  HeldOrder,
  Item,
  ItemSupplyUse,
  Order,
  Page,
  StockMovement,
  StockTransfer,
  Supply,
} from '../types'
import { hashPassword, newSalt, passwordMatches } from './passwords'
import { createSeed, DEMO_ACCOUNTS } from './seed'
import {
  browserStorage,
  MockStore,
  type KeyValueStorage,
  type MockBranch,
  type MockBranchStock,
  type MockBusiness,
  type MockDb,
  type MockHeldOrder,
  type MockItem,
  type MockOrder,
  type MockStaffBranch,
  type MockStockMovement,
  type MockSupply,
  type MockTransfer,
  type MockUser,
} from './store'

type StockMode = { tracksOwnStock: boolean; supplies: SupplyUse[] }

/** True when two ways of counting stock are the same (supply order doesn't matter). */
function sameStockMode(a: StockMode, b: StockMode): boolean {
  if (a.tracksOwnStock !== b.tracksOwnStock || a.supplies.length !== b.supplies.length) return false
  const key = (mode: StockMode) =>
    mode.supplies
      .map((use) => `${use.supplyId}:${use.unitsPerSale}`)
      .sort()
      .join('|')
  return key(a) === key(b)
}

/**
 * The demo implementation of TallyboxApi: demo data kept in this browser.
 *
 * It enforces the same rules as the real backend (and passes the same
 * contract tests), so the screens work the same on either.
 * Each browser tab has its own signed-in person, while the data is shared by
 * all tabs, so the developer can act in one tab and see an owner's tab react.
 */

export interface MockApiOptions {
  /** Where the demo data lives. Default: localStorage. */
  storage?: KeyValueStorage
  /** Where this tab's signed-in person is remembered. Default: sessionStorage. */
  sessionStorage?: KeyValueStorage
  /** Pretend network delay, so loading states are visible. Default 250 ms. */
  delayMs?: number
  now?: () => Date
  isOnline?: () => boolean
  deviceId?: () => string
  seed?: (now: Date) => Promise<MockDb>
}

const SESSION_KEY = 'tb.demo.session'
const SIGN_IN_FAILURES_PER_15_MIN = 10
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function fail(code: AppErrorCode, details?: Record<string, unknown>): never {
  throw new AppError(code, details ? { details } : {})
}

function tabStorage(): KeyValueStorage {
  const get = (): Storage | null => {
    try {
      return window.sessionStorage
    } catch {
      return null
    }
  }
  const memory = new Map<string, string>()
  return {
    get: (key) => {
      try {
        return get()?.getItem(key) ?? memory.get(key) ?? null
      } catch {
        return memory.get(key) ?? null
      }
    },
    set: (key, value) => {
      try {
        get()?.setItem(key, value)
      } catch {
        // Fall through to memory.
      }
      memory.set(key, value)
    },
    remove: (key) => {
      try {
        get()?.removeItem(key)
      } catch {
        // Nothing to do.
      }
      memory.delete(key)
    },
  }
}

function cleanText(value: string | null | undefined): string | null {
  const cleaned = (value ?? '').trim().replace(/\s+/g, ' ')
  return cleaned === '' ? null : cleaned
}

function isLimited(
  counters: RateCounters,
  key: string,
  max: number,
  windowMs: number,
  nowMs: number,
) {
  const current = counters[key]
  return (
    current !== undefined &&
    current.windowStart === Math.floor(nowMs / windowMs) * windowMs &&
    current.count >= max
  )
}

export function createMockApi(options: MockApiOptions = {}): TallyboxApi {
  const now = options.now ?? (() => new Date())
  const delayMs = options.delayMs ?? 250
  const isOnline = options.isOnline ?? (() => navigator.onLine)
  const getDeviceId = options.deviceId ?? browserDeviceId
  const sessions = options.sessionStorage ?? tabStorage()
  const store = new MockStore(options.storage ?? browserStorage(), () =>
    (options.seed ?? createSeed)(now()),
  )

  // --- Plumbing ------------------------------------------------------------

  /** Every call starts here: a short pause, the network check, the latest data. */
  async function begin(): Promise<MockDb> {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (!isOnline()) fail('offline')
    return store.read()
  }

  const signedInUserId = () => sessions.get(SESSION_KEY)
  const setSignedIn = (userId: string | null) =>
    userId ? sessions.set(SESSION_KEY, userId) : sessions.remove(SESSION_KEY)

  const businessOf = (db: MockDb, id: string | null) =>
    id ? db.businesses.find((business) => business.id === id) : undefined

  const accessFacts = (business: MockBusiness) => ({
    status: business.status,
    accessEndsAt: business.accessEndsAt,
  })

  /** Decides, live, whether this person may use the app, and as whom. */
  function sessionFor(db: MockDb, user: MockUser): SessionResult {
    if (user.role === 'super_admin') {
      return {
        kind: 'user',
        user: {
          id: user.id,
          role: 'super_admin',
          displayName: user.displayName,
          email: user.email,
          username: null,
          staffRole: null,
          businessId: null,
          businessName: null,
          businessCode: null,
          currencyCode: null,
          timezone: null,
          accessEndsAt: null,
        },
      }
    }

    const business = businessOf(db, user.businessId)
    if (!business) {
      return {
        kind: 'blocked',
        notice: { reason: 'no_profile', businessName: null, accessEndedAt: null },
      }
    }

    const notice = (reason: BlockedNotice['reason']): SessionResult => ({
      kind: 'blocked',
      notice: {
        reason,
        businessName: business.name,
        accessEndedAt: reason === 'access_ended' ? business.accessEndsAt : null,
      },
    })

    // A business-wide block is reported before a turned-off account.
    const access = businessAccessState(accessFacts(business), now())
    if (access === 'suspended') return notice('suspended')
    if (access === 'ended') return notice('access_ended')
    if (!user.active) return notice('disabled')

    const sessionUser: SessionUser = {
      id: user.id,
      role: user.role,
      displayName: user.displayName,
      email: user.email,
      username: user.username,
      staffRole: user.role === 'staff' ? (user.staffRole ?? 'sales') : null,
      businessId: business.id,
      businessName: business.name,
      businessCode: business.businessCode,
      currencyCode: business.currencyCode,
      timezone: business.timezone,
      accessEndsAt: business.accessEndsAt,
    }
    return { kind: 'user', user: sessionUser }
  }

  const BLOCKED_CODE: Record<BlockedNotice['reason'], AppErrorCode> = {
    suspended: 'business_suspended',
    access_ended: 'access_ended',
    disabled: 'account_disabled',
    no_profile: 'permission_denied',
  }

  /** The signed-in member, checked live. Stops if they may not do this right now. */
  function requireMember(db: MockDb, roles: readonly ('owner' | 'staff')[]) {
    const user = db.users.find((candidate) => candidate.id === signedInUserId())
    if (!user) fail('unauthenticated')
    const result = sessionFor(db, user)
    if (result.kind === 'blocked') fail(BLOCKED_CODE[result.notice.reason])
    if (result.user.role === 'super_admin' || !roles.includes(result.user.role)) {
      fail('permission_denied')
    }
    return { user, business: businessOf(db, user.businessId)! }
  }

  /** The developer portal answers "not found" to everyone else, so it stays hidden. */
  function requireDeveloper(db: MockDb): MockUser {
    const user = db.users.find((candidate) => candidate.id === signedInUserId())
    if (!user || user.role !== 'super_admin') fail('not_found')
    return user
  }

  /** Where a person works now. */
  const branchIdsOf = (db: MockDb, userId: string) =>
    db.staffBranches
      .filter((entry) => entry.profileId === userId && entry.endedAt === null)
      .map((entry) => entry.branchId)

  /** A staff member as the reader sees them: managers see only their own branches. */
  function toStaffMember(db: MockDb, user: MockUser, visibleBranchIds?: readonly string[]) {
    const branchIds = branchIdsOf(db, user.id)
    const member: StaffMember = {
      id: user.id,
      displayName: user.displayName,
      username: user.username ?? '',
      active: user.active,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      staffRole: user.staffRole ?? 'sales',
      branchIds: visibleBranchIds
        ? branchIds.filter((branchId) => visibleBranchIds.includes(branchId))
        : branchIds,
    }
    return member
  }

  // --- Who may do what, where (the same table as the database) ---------------

  const roleOf = (user: MockUser): 'owner' | StaffRole =>
    user.role === 'owner' ? 'owner' : (user.staffRole ?? 'sales')

  const worksAt = (db: MockDb, userId: string, branchId: string) =>
    db.staffBranches.some(
      (entry) =>
        entry.profileId === userId && entry.branchId === branchId && entry.endedAt === null,
    )

  /** Stops unless this person may do this at this branch. Owners always may. */
  function requireAt(db: MockDb, user: MockUser, branchId: string, action: Action): void {
    if (user.role === 'owner') return
    if (!roleCan(roleOf(user), action) || !worksAt(db, user.id, branchId)) {
      fail('permission_denied')
    }
  }

  /** The branches (of their business) where this person may do this. */
  function branchIdsWhere(db: MockDb, user: MockUser, action: Action): string[] {
    return db.branches
      .filter(
        (branch) =>
          branch.businessId === user.businessId &&
          roleCan(roleOf(user), action) &&
          (user.role === 'owner' || worksAt(db, user.id, branch.id)),
      )
      .map((branch) => branch.id)
  }

  /** May this person turn that staff member on or off, or reset their password? */
  function mayManage(db: MockDb, user: MockUser, staff: MockUser): boolean {
    if (user.role === 'owner') return true
    if (roleOf(user) !== 'manager') return false
    return managerMayManage(branchIdsOf(db, user.id), {
      staffRole: staff.staffRole ?? 'sales',
      branchIds: branchIdsOf(db, staff.id),
    })
  }

  function toAdminBusiness(db: MockDb, business: MockBusiness): AdminBusiness {
    const people = db.users.filter((user) => user.businessId === business.id)
    const owner = people.find((user) => user.id === business.ownerId)
    const lastActivity = people
      .map((user) => user.lastLoginAt)
      .filter((value): value is string => value !== null)
      .sort()
      .at(-1)
    return {
      id: business.id,
      name: business.name,
      businessCode: business.businessCode,
      status: business.status,
      accessEndsAt: business.accessEndsAt,
      accessFilter: accessFilterFor(accessFacts(business), now()),
      createdAt: business.createdAt,
      ownerName: owner?.displayName ?? null,
      ownerEmail: owner?.email ?? null,
      staffCount: people.filter((user) => user.role === 'staff').length,
      lastActivityAt: lastActivity ?? null,
      suspendedAt: business.suspendedAt,
      suspendedReason: business.suspendedReason,
    }
  }

  /** Counts a failed attempt. Returns false once the limit is passed. */
  function countFailure(db: MockDb, key: string, max: number, windowMs: number): boolean {
    const result = hitRateLimit(db.rateLimits, key, max, windowMs, now().getTime())
    db.rateLimits = result.counters
    store.write(db)
    return result.allowed
  }

  const todayKey = (business: MockBusiness) => dateKey(now(), business.timezone)

  // --- Branches and the stock kept at each ------------------------------------

  function mainBranchOf(db: MockDb, businessId: string): MockBranch {
    return db.branches.find((branch) => branch.businessId === businessId && branch.isDefault)!
  }

  /**
   * The branch an action happens at: the one given (it must be this
   * business's, and open unless allowClosed), or the main branch.
   */
  function branchForAction(
    db: MockDb,
    business: MockBusiness,
    branchId: string | null | undefined,
    { allowClosed = false }: { allowClosed?: boolean } = {},
  ): MockBranch {
    if (branchId === null || branchId === undefined) return mainBranchOf(db, business.id)
    const branch = db.branches.find(
      (candidate) => candidate.id === branchId && candidate.businessId === business.id,
    )
    if (!branch) fail('not_found')
    if (!branch.active && !allowClosed) fail('branch_inactive')
    return branch
  }

  /** The branch a member may read stock or reports of: staff only open ones. */
  function readableBranch(
    db: MockDb,
    business: MockBusiness,
    user: MockUser,
    branchId: string | null | undefined,
  ): MockBranch {
    if (user.role === 'owner') return branchForAction(db, business, branchId, { allowClosed: true })
    // Staff see only the open branches they work at.
    const branch =
      branchId === null || branchId === undefined
        ? mainBranchOf(db, business.id)
        : db.branches.find(
            (candidate) => candidate.id === branchId && candidate.businessId === business.id,
          )
    if (!branch || !branch.active || !worksAt(db, user.id, branch.id)) fail('not_found')
    return branch
  }

  /** A staff member this person may turn on or off, or give a new password. */
  function manageableStaff(
    db: MockDb,
    user: MockUser,
    business: MockBusiness,
    staffId: string,
  ): MockUser {
    const staff = db.users.find(
      (person) =>
        person.id === staffId && person.businessId === business.id && person.role === 'staff',
    )
    if (!staff) fail(user.role === 'owner' ? 'not_found' : 'permission_denied')
    if (!mayManage(db, user, staff)) fail('permission_denied')
    return staff
  }

  /**
   * The branches a staff member is to work at: at least one, all this
   * business's, and open (unless they already work there).
   */
  function staffBranchChoice(
    db: MockDb,
    business: MockBusiness,
    branchIds: readonly string[],
    staff: MockUser | null,
  ): string[] {
    const wanted = [...new Set(branchIds)]
    if (wanted.length === 0 || wanted.length > 100) fail('validation')
    const branches = wanted.map((branchId) =>
      db.branches.find((branch) => branch.id === branchId && branch.businessId === business.id),
    )
    if (branches.some((branch) => !branch)) fail('not_found')
    if (
      branches.some((branch) => !branch!.active && !(staff && worksAt(db, staff.id, branch!.id)))
    ) {
      fail('branch_inactive')
    }
    return wanted
  }

  /** Where a staff member works from now: left-out branches end, kept as history. */
  function placeStaff(
    db: MockDb,
    business: MockBusiness,
    staff: MockUser,
    branchIds: readonly string[],
    by: MockUser,
  ): void {
    const at = now().toISOString()
    for (const entry of db.staffBranches) {
      if (
        entry.profileId === staff.id &&
        entry.endedAt === null &&
        !branchIds.includes(entry.branchId)
      ) {
        entry.endedAt = at
      }
    }
    for (const branchId of branchIds) {
      if (worksAt(db, staff.id, branchId)) continue
      const placement: MockStaffBranch = {
        id: `placement-${crypto.randomUUID()}`,
        businessId: business.id,
        profileId: staff.id,
        branchId,
        startedAt: at,
        endedAt: null,
        assignedBy: by.id,
      }
      db.staffBranches.push(placement)
    }
  }

  /**
   * For a sale made offline: could this person sell at this branch when it was
   * made? The branch was open then, they worked there then, and their role
   * allows selling (unless it changed after the sale).
   */
  function couldSellAt(db: MockDb, user: MockUser, branch: MockBranch, at: Date): boolean {
    // Dated before the account existed: a phone clock behind. It counts from then.
    const sold = at.toISOString()
    const when = sold > user.createdAt ? sold : user.createdAt
    if (!branch.active && !((branch.closedAt ?? '') >= when)) return false
    if (user.role === 'owner') return true
    const worked = db.staffBranches.some(
      (entry) =>
        entry.profileId === user.id &&
        entry.branchId === branch.id &&
        entry.startedAt <= when &&
        (entry.endedAt === null || entry.endedAt > when),
    )
    return worked && (roleCan(roleOf(user), 'sell') || (user.staffRoleChangedAt ?? '') > when)
  }

  /** Reports and the dashboard: one branch they may view, or every branch (owners). */
  function reportBranch(
    db: MockDb,
    business: MockBusiness,
    user: MockUser,
    branchId: string | null | undefined,
  ): MockBranch | null {
    if (!branchId) {
      if (user.role !== 'owner') fail('permission_denied')
      return null
    }
    const branch = readableBranch(db, business, user, branchId)
    requireAt(db, user, branch.id, 'view_sales')
    return branch
  }

  type StockKey = { itemId: string } | { supplyId: string }

  function stockRowAt(db: MockDb, branchId: string, key: StockKey): MockBranchStock | undefined {
    return db.branchStock.find(
      (row) =>
        row.branchId === branchId &&
        ('itemId' in key ? row.itemId === key.itemId : row.supplyId === key.supplyId),
    )
  }

  /** Stock at a branch. A missing row is 0. */
  const quantityAt = (db: MockDb, branchId: string, key: StockKey) =>
    stockRowAt(db, branchId, key)?.quantity ?? 0

  /** Stock across every branch of the business. */
  const quantityEverywhere = (db: MockDb, key: StockKey) =>
    db.branchStock
      .filter((row) =>
        'itemId' in key ? row.itemId === key.itemId : row.supplyId === key.supplyId,
      )
      .reduce((sum, row) => sum + row.quantity, 0)

  /** An item as it stands at a branch: that branch's quantity and low-stock level. */
  function itemAt(db: MockDb, item: MockItem, branchId: string) {
    const row = stockRowAt(db, branchId, { itemId: item.id })
    return {
      ...item,
      quantity: row?.quantity ?? 0,
      lowStockLevel: row?.lowStockLevel ?? item.lowStockLevel,
    }
  }

  function supplyAt(db: MockDb, supply: MockSupply, branchId: string) {
    const row = stockRowAt(db, branchId, { supplyId: supply.id })
    return {
      ...supply,
      quantity: row?.quantity ?? 0,
      lowStockLevel: row?.lowStockLevel ?? supply.lowStockLevel,
    }
  }

  /** The supplies an item uses per unit sold. */
  function usesOf(db: MockDb, itemId: string): SupplyUse[] {
    return db.itemSupplies
      .filter((use) => use.itemId === itemId)
      .map((use) => ({ supplyId: use.supplyId, unitsPerSale: use.unitsPerSale }))
  }

  /** The business's supplies with their quantities at a branch. */
  function suppliesAt(db: MockDb, businessId: string, branchId: string) {
    return new Map(
      db.supplies
        .filter((supply) => supply.businessId === businessId)
        .map((supply) => [supply.id, supplyAt(db, supply, branchId)]),
    )
  }

  function sellableFacts(db: MockDb, item: MockItem, branchId: string): StockFacts {
    return {
      id: item.id,
      name: item.name,
      price: item.price,
      active: item.active,
      tracksOwnStock: item.tracksOwnStock,
      quantity: quantityAt(db, branchId, { itemId: item.id }),
      supplies: usesOf(db, item.id),
    }
  }

  function describeUses(db: MockDb, uses: readonly SupplyUse[]): ItemSupplyUse[] {
    return uses.map((use) => {
      const supply = db.supplies.find((candidate) => candidate.id === use.supplyId)
      return {
        supplyId: use.supplyId,
        name: supply?.name ?? 'Removed supply',
        unit: supply?.unit ?? null,
        unitsPerSale: use.unitsPerSale,
      }
    })
  }

  /**
   * An item as the app sees it at a branch: what can be sold there now (own
   * stock) and what its supplies there cover.
   */
  function toItem(db: MockDb, branchId: string) {
    return (record: MockItem): Item => {
      const item = itemAt(db, record, branchId)
      const uses = usesOf(db, item.id)
      return {
        id: item.id,
        name: item.name,
        category: item.category,
        unit: item.unit,
        price: item.price,
        tracksOwnStock: item.tracksOwnStock,
        quantity: item.quantity,
        supplies: describeUses(db, uses),
        available: availableToSell(item),
        suppliesCover: suppliesCover(
          sellableFacts(db, item, branchId),
          suppliesAt(db, item.businessId, branchId),
        ),
        lowStockLevel: item.lowStockLevel,
        active: item.active,
      }
    }
  }

  function toSupply(db: MockDb, branchId: string) {
    return (record: MockSupply): Supply => {
      const supply = supplyAt(db, record, branchId)
      return {
        id: supply.id,
        name: supply.name,
        unit: supply.unit,
        quantity: supply.quantity,
        lowStockLevel: supply.lowStockLevel,
        active: supply.active,
        usedBy: db.itemSupplies
          .filter((use) => use.supplyId === supply.id)
          .map((use) => ({ use, item: db.items.find((candidate) => candidate.id === use.itemId) }))
          .filter(({ item }) => item?.active)
          .map(({ use, item }) => ({
            itemId: use.itemId,
            name: item!.name,
            unitsPerSale: use.unitsPerSale,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }
    }
  }

  function toBranch(branch: MockBranch): Branch {
    return {
      id: branch.id,
      name: branch.name,
      code: branch.code,
      address: branch.address,
      phone: branch.phone,
      isDefault: branch.isDefault,
      active: branch.active,
    }
  }

  /** A branch from the owner's form: cleaned, or refused with validation. */
  function branchFields(input: BranchInput) {
    const name = cleanText(input.name)
    const code = normalizeBranchCode(input.code ?? '')
    if (
      !input.branchId ||
      !name ||
      name.length > BRANCH_LIMITS.nameMax ||
      !isValidBranchCode(code)
    ) {
      fail('validation')
    }
    return {
      name,
      code,
      address: optional(input.address, BRANCH_LIMITS.addressMax),
      phone: optional(input.phone, BRANCH_LIMITS.phoneMax),
    }
  }

  /** Two branches of a business never share a name (any case) or a code. */
  function branchClash(
    db: MockDb,
    businessId: string,
    branchId: string,
    fields: { name: string; code: string },
  ): void {
    const others = db.branches.filter(
      (branch) => branch.businessId === businessId && branch.id !== branchId,
    )
    if (others.some((branch) => branch.name.toLowerCase() === fields.name.toLowerCase())) {
      fail('branch_name_taken')
    }
    if (others.some((branch) => branch.code === fields.code)) fail('branch_code_taken')
  }

  function toOrder(order: MockOrder): Order {
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      branchId: order.branchId,
      status: order.status,
      staffId: order.staffId,
      staffName: order.staffName,
      total: order.total,
      paymentMethod: order.paymentMethod,
      paymentReference: order.paymentReference,
      paymentConfirmedByName: order.paymentConfirmedByName,
      paymentConfirmedAt: order.paymentConfirmedAt,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      note: order.note,
      dateKey: order.dateKey,
      createdAt: order.createdAt,
      voidedAt: order.voidedAt,
      voidedByName: order.voidedByName,
      voidReason: order.voidReason,
      lines: order.lines.map((line) => ({ ...line })),
      offlineRef: order.offlineRef ?? null,
      offlineFlags: [...(order.offlineFlags ?? [])],
    }
  }

  function toHeldOrder(db: MockDb, held: MockHeldOrder): HeldOrder {
    const lines = held.lines.map((line) => {
      const item = db.items.find((candidate) => candidate.id === line.itemId)
      return {
        itemId: line.itemId,
        quantity: line.quantity,
        name: item?.name ?? 'Removed item',
        unitPrice: item?.price ?? 0,
        available: item ? availableToSell(itemAt(db, item, held.branchId)) : 0,
        active: item?.active ?? false,
      }
    })
    return {
      id: held.id,
      branchId: held.branchId,
      staffId: held.staffId,
      staffName: held.staffName,
      customerName: held.customerName,
      customerPhone: held.customerPhone,
      note: held.note,
      createdAt: held.createdAt,
      updatedAt: held.updatedAt,
      lines,
      total: lines.reduce(
        (sum, line) => sum + (line.active ? line.unitPrice * line.quantity : 0),
        0,
      ),
    }
  }

  /** Optional text fields: trimmed, blank becomes null, too long is refused. */
  function optional(value: string | null | undefined, max: number): string | null {
    const cleaned = cleanText(value)
    if ((cleaned?.length ?? 0) > max) fail('validation')
    return cleaned
  }

  /** What a stock change applies to: an item's own stock or a shared supply. */
  type StockTarget = { kind: 'item'; record: MockItem } | { kind: 'supply'; record: MockSupply }

  /**
   * The one way stock changes: a branch's quantity and a ledger entry,
   * together. The caller writes the data once everything has succeeded.
   */
  function moveStock(
    db: MockDb,
    business: MockBusiness,
    user: MockUser,
    branch: MockBranch,
    target: StockTarget,
    type: MovementType,
    delta: number,
    extra: Partial<MockStockMovement> = {},
  ): void {
    const at = now()
    const record = target.record
    const key: StockKey = target.kind === 'item' ? { itemId: record.id } : { supplyId: record.id }
    let row = stockRowAt(db, branch.id, key)
    if (!row) {
      row = {
        branchId: branch.id,
        businessId: business.id,
        itemId: target.kind === 'item' ? record.id : null,
        supplyId: target.kind === 'supply' ? record.id : null,
        quantity: 0,
        lowStockLevel: null,
      }
      db.branchStock.push(row)
    }
    const before = row.quantity
    row.quantity = before + delta
    db.stockMovements.push({
      id: `move-${crypto.randomUUID()}`,
      businessId: business.id,
      branchId: branch.id,
      itemId: target.kind === 'item' ? record.id : null,
      supplyId: target.kind === 'supply' ? record.id : null,
      itemName: record.name,
      sourceItemId: null,
      sourceItemName: null,
      type,
      delta,
      quantityBefore: before,
      quantityAfter: row.quantity,
      reason: null,
      note: null,
      orderId: null,
      restockId: null,
      supplier: null,
      unitCost: null,
      createdBy: user.id,
      createdByName: user.displayName,
      dateKey: dateKey(at, business.timezone),
      createdAt: at.toISOString(),
      ...extra,
    })
  }

  /** Finds the item or supply a restock or adjustment names, in this business. */
  function stockTarget(
    db: MockDb,
    business: MockBusiness,
    line: { itemId?: string | undefined; supplyId?: string | undefined },
    // Restocks need the item or supply to be in use; a count may be made of archived stock too.
    { allowArchived = false }: { allowArchived?: boolean } = {},
  ): StockTarget {
    if (Boolean(line.itemId) === Boolean(line.supplyId)) fail('validation')
    if (line.itemId) {
      const item = db.items.find(
        (candidate) => candidate.id === line.itemId && candidate.businessId === business.id,
      )
      if (!item || item.removedAt) fail('not_found')
      if (!item.active && !allowArchived) fail('item_archived')
      if (!item.tracksOwnStock) fail('stock_not_counted')
      return { kind: 'item', record: item }
    }
    const supply = db.supplies.find(
      (candidate) => candidate.id === line.supplyId && candidate.businessId === business.id,
    )
    if (!supply || supply.removedAt) fail('not_found')
    if (!supply.active && !allowArchived) fail('item_archived')
    return { kind: 'supply', record: supply }
  }

  /** A transfer this person may see: from or to a branch whose stock they may see. */
  function visibleTransfer(
    db: MockDb,
    business: MockBusiness,
    user: MockUser,
    transferId: string,
  ): MockTransfer {
    const transfer = db.transfers.find(
      (candidate) => candidate.id === transferId && candidate.businessId === business.id,
    )
    const visible = branchIdsWhere(db, user, 'view_stock')
    if (
      !transfer ||
      (!visible.includes(transfer.fromBranchId) && !visible.includes(transfer.toBranchId))
    ) {
      fail('not_found')
    }
    return transfer
  }

  /** The item or supply a transfer line moves (archived ones too: they are already on their way). */
  function transferTarget(db: MockDb, line: MockTransfer['lines'][number]): StockTarget {
    if (line.itemId) {
      return { kind: 'item', record: db.items.find((item) => item.id === line.itemId)! }
    }
    return { kind: 'supply', record: db.supplies.find((supply) => supply.id === line.supplyId)! }
  }

  function toTransfer(transfer: MockTransfer): StockTransfer {
    return {
      id: transfer.id,
      number: transfer.number,
      fromBranchId: transfer.fromBranchId,
      toBranchId: transfer.toBranchId,
      status: transfer.status,
      note: transfer.note,
      discrepancyNote: transfer.discrepancyNote,
      createdById: transfer.createdBy,
      createdByName: transfer.createdByName,
      createdAt: transfer.createdAt,
      dispatchedByName: transfer.dispatchedByName,
      dispatchedAt: transfer.dispatchedAt,
      receivedByName: transfer.receivedByName,
      receivedAt: transfer.receivedAt,
      cancelledByName: transfer.cancelledByName,
      cancelledAt: transfer.cancelledAt,
      lines: transfer.lines.map((line) => ({ ...line })),
    }
  }

  /** The transfers (any status) with a line for this item or supply. */
  const transfersWith = (db: MockDb, key: StockKey) =>
    db.transfers.filter((transfer) =>
      transfer.lines.some((line) =>
        'itemId' in key ? line.itemId === key.itemId : line.supplyId === key.supplyId,
      ),
    )

  function toMovement(db: MockDb, move: MockStockMovement): StockMovement {
    return {
      id: move.id,
      branchId: move.branchId,
      itemId: move.itemId,
      supplyId: move.supplyId,
      itemName: move.itemName,
      sourceItemId: move.sourceItemId,
      sourceItemName: move.sourceItemName,
      type: move.type,
      delta: move.delta,
      quantityBefore: move.quantityBefore,
      quantityAfter: move.quantityAfter,
      reason: isAdjustReason(move.reason) ? move.reason : null,
      note: move.note,
      orderId: move.orderId,
      orderNumber: move.orderId
        ? (db.orders.find((order) => order.id === move.orderId)?.orderNumber ?? null)
        : null,
      restockId: move.restockId,
      transferId: move.transferId ?? null,
      transferNumber: move.transferId
        ? (db.transfers.find((transfer) => transfer.id === move.transferId)?.number ?? null)
        : null,
      supplier: move.supplier,
      unitCost: move.unitCost,
      createdById: move.createdBy,
      createdByName: move.createdByName,
      dateKey: move.dateKey,
      createdAt: move.createdAt,
    }
  }

  function toSettings(business: MockBusiness): BusinessSettings {
    return {
      id: business.id,
      name: business.name,
      businessCode: business.businessCode,
      currencyCode: business.currencyCode,
      timezone: business.timezone,
      address: business.address,
      phone: business.phone,
      receiptFooter: business.receiptFooter,
      defaultLowStockLevel: business.defaultLowStockLevel,
      logoUrl: business.logoUrl,
      watermark: business.watermark ?? DEFAULT_WATERMARK,
      accessEndsAt: business.accessEndsAt,
      branchesEnabled: business.branchesEnabled,
      maxBranches: business.maxBranches,
    }
  }

  function page<Row>(rows: Row[], offset = 0, limit = 25): Page<Row> {
    const size = Math.min(Math.max(limit, 1), 100)
    const start = Math.max(offset, 0)
    return { rows: rows.slice(start, start + size), total: rows.length }
  }

  const isWholeIn = (value: unknown, min: number, max: number): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

  /** A cart from the browser: merged, whole numbers, at least one line. */
  function cartFrom(lines: readonly CartLine[]): CartLine[] {
    const normalized = normalizeCart(lines)
    if (!normalized || normalized.length === 0) fail('validation')
    return normalized
  }

  // --- The API -------------------------------------------------------------

  const api: TallyboxApi = {
    source: 'mock',
    requiresCaptcha: false,

    auth: {
      async signIn(input) {
        const db = await begin()
        const key = `sign-in:device:${getDeviceId()}`
        const nowMs = now().getTime()
        if (isLimited(db.rateLimits, key, SIGN_IN_FAILURES_PER_15_MIN, 15 * MINUTE, nowMs)) {
          fail('rate_limited')
        }

        let user: MockUser | undefined
        if (input.portal === 'owner') {
          const email = input.email.trim().toLowerCase()
          user = db.users.find(
            (candidate) => candidate.email === email && candidate.role !== 'staff',
          )
        } else {
          const business = db.businesses.find(
            (candidate) => candidate.businessCode === normalizeBusinessCode(input.businessCode),
          )
          const username = normalizeUsername(input.username)
          user = business
            ? db.users.find(
                (candidate) =>
                  candidate.businessId === business.id &&
                  candidate.role === 'staff' &&
                  candidate.username === username,
              )
            : undefined
        }

        const correct =
          user !== undefined &&
          (await passwordMatches(input.password, user.passwordSalt, user.passwordHash))
        if (!user || !correct) {
          const allowed = countFailure(db, key, SIGN_IN_FAILURES_PER_15_MIN, 15 * MINUTE)
          // One answer for every wrong detail, so nothing can be discovered.
          fail(allowed ? 'invalid_credentials' : 'rate_limited')
        }

        const result = sessionFor(db, user)
        if (result.kind === 'blocked') {
          setSignedIn(null)
          return result
        }

        user.lastLoginAt = now().toISOString()
        store.write(db)
        setSignedIn(user.id)
        return result
      },

      async getSession() {
        const userId = signedInUserId()
        if (!userId) return null
        const db = await begin()
        const user = db.users.find((candidate) => candidate.id === userId)
        if (!user) {
          setSignedIn(null)
          return null
        }
        const result = sessionFor(db, user)
        if (result.kind === 'blocked') setSignedIn(null)
        return result
      },

      async signOut() {
        setSignedIn(null)
        return Promise.resolve()
      },

      async changePassword({ currentPassword, newPassword }) {
        const db = await begin()
        const user = db.users.find((candidate) => candidate.id === signedInUserId())
        if (!user) fail('unauthenticated')
        if (user.role !== 'super_admin') requireMember(db, ['owner', 'staff'])
        if (!(await passwordMatches(currentPassword, user.passwordSalt, user.passwordHash))) {
          fail('wrong_password')
        }
        if (newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) {
          fail('weak_password')
        }
        const salt = newSalt()
        user.passwordSalt = salt
        user.passwordHash = await hashPassword(newPassword, salt)
        store.write(db)
      },

      // Demo reset links are pretend (https://reset.demo.invalid/...): nothing to open.
      async openPasswordResetLink() {
        await begin()
        return fail('reset_link_invalid')
      },

      async completePasswordReset() {
        await begin()
        fail('reset_link_invalid')
      },
    },

    registration: {
      async isBusinessCodeAvailable(businessCode) {
        const db = await begin()
        const code = normalizeBusinessCode(businessCode)
        if (!isValidBusinessCode(code)) return false
        return !db.businesses.some((business) => business.businessCode === code)
      },

      async registerBusiness(input) {
        const db = await begin()
        const email = input.email.trim().toLowerCase()
        const businessCode = normalizeBusinessCode(input.businessCode)
        const businessName = cleanText(input.businessName)
        const ownerName = cleanText(input.ownerName)
        const phone = cleanText(input.phone)

        // Repeated wrong codes are limited per device and per email.
        const keys = [`register:device:${getDeviceId()}`, `register:email:${email}`]
        if (
          keys.some((key) =>
            isLimited(db.rateLimits, key, REGISTER_ATTEMPTS_PER_HOUR, HOUR, now().getTime()),
          )
        ) {
          fail('rate_limited')
        }

        if (
          !businessName ||
          businessName.length < LIMITS.businessNameMin ||
          businessName.length > LIMITS.businessNameMax ||
          !ownerName ||
          ownerName.length > LIMITS.displayNameMax ||
          !EMAIL_PATTERN.test(email) ||
          email.length > LIMITS.emailMax ||
          input.password.length < PASSWORD_MIN ||
          input.password.length > PASSWORD_MAX ||
          (phone?.length ?? 0) > LIMITS.phoneMax
        ) {
          fail('validation')
        }
        if (!isValidBusinessCode(businessCode)) fail('business_code_invalid')

        const codeHash = await hashActivationCode(input.activationCode)
        const activation = isWellFormedActivationCode(input.activationCode)
          ? db.activationCodes.find((candidate) => candidate.codeHash === codeHash)
          : undefined

        const problem = codeProblem(activation, email, now())
        if (problem) {
          const allowed = keys
            .map((key) => countFailure(db, key, REGISTER_ATTEMPTS_PER_HOUR, HOUR))
            .every(Boolean)
          fail(allowed ? problem : 'rate_limited')
        }

        if (db.businesses.some((business) => business.businessCode === businessCode)) {
          fail('business_code_taken')
        }
        if (db.users.some((user) => user.email === email)) fail('email_taken')

        const stamp = now().toISOString()
        const businessId = `biz-${crypto.randomUUID()}`
        const ownerId = `user-${crypto.randomUUID()}`
        const salt = newSalt()

        db.businesses.push({
          id: businessId,
          name: businessName,
          businessCode,
          status: 'active',
          ownerId,
          plan: 'standard',
          subscriptionStatus: 'active',
          accessEndsAt: accessEndFromCode(activation!.accessDays, now()),
          currencyCode: 'NGN',
          timezone: isValidTimeZone(input.timezone) ? input.timezone : 'UTC',
          phone,
          address: null,
          createdAt: stamp,
          suspendedAt: null,
          suspendedReason: null,
          orderCounter: 0,
          receiptFooter: null,
          defaultLowStockLevel: 5,
          logoUrl: null,
          branchesEnabled: false,
          maxBranches: 1,
        })
        // Every business starts with its main branch.
        db.branches.push({
          id: `branch-${crypto.randomUUID()}`,
          businessId,
          name: 'Main branch',
          code: 'main',
          address: null,
          phone: null,
          isDefault: true,
          active: true,
          createdAt: stamp,
        })
        db.users.push({
          id: ownerId,
          role: 'owner',
          businessId,
          email,
          username: null,
          displayName: ownerName,
          active: true,
          passwordSalt: salt,
          passwordHash: await hashPassword(input.password, salt),
          createdAt: stamp,
          createdBy: null,
          lastLoginAt: null,
        })
        Object.assign(activation!, { status: 'used', usedAt: stamp, usedByBusinessId: businessId })

        // One write: everything is created together, or nothing is.
        store.write(db)
        return { businessCode }
      },
    },

    branches: {
      async list() {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        return sortBranches(
          db.branches.filter(
            (branch) =>
              branch.businessId === business.id &&
              (user.role === 'owner' || (branch.active && worksAt(db, user.id, branch.id))),
          ),
        ).map(toBranch)
      },

      async create(input) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const fields = branchFields(input)
        const sameId = db.branches.find((branch) => branch.id === input.branchId)
        if (sameId) {
          // Saved before: a retry or a double tap. An id of another business is refused.
          if (sameId.businessId !== business.id) fail('conflict')
          return toBranch(sameId)
        }
        const verdict = canOpenBranch(
          { enabled: business.branchesEnabled, maxBranches: business.maxBranches },
          db.branches.filter((branch) => branch.businessId === business.id),
          { adding: true },
        )
        if (verdict !== 'ok') fail(verdict)
        branchClash(db, business.id, input.branchId, fields)
        const branch: MockBranch = {
          id: input.branchId,
          businessId: business.id,
          ...fields,
          isDefault: false,
          active: true,
          createdAt: now().toISOString(),
        }
        db.branches.push(branch)
        store.write(db)
        return toBranch(branch)
      },

      async update(input) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const fields = branchFields(input)
        const branch = db.branches.find(
          (candidate) => candidate.id === input.branchId && candidate.businessId === business.id,
        )
        if (!branch) fail('not_found')
        branchClash(db, business.id, branch.id, fields)
        Object.assign(branch, fields)
        store.write(db)
        return toBranch(branch)
      },

      async setActive({ branchId, active }) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        if (typeof active !== 'boolean') fail('validation')
        const branch = db.branches.find(
          (candidate) => candidate.id === branchId && candidate.businessId === business.id,
        )
        if (!branch) fail('not_found')
        if (branch.active === active) return toBranch(branch)
        if (!active && branch.isDefault) fail('branch_is_default')
        if (active) {
          const verdict = canOpenBranch(
            { enabled: business.branchesEnabled, maxBranches: business.maxBranches },
            db.branches.filter((candidate) => candidate.businessId === business.id),
            { adding: false },
          )
          if (verdict !== 'ok') fail(verdict)
        }
        branch.active = active
        branch.closedAt = active ? null : now().toISOString()
        store.write(db)
        return toBranch(branch)
      },

      async setDefault(branchId) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const branch = db.branches.find(
          (candidate) => candidate.id === branchId && candidate.businessId === business.id,
        )
        if (!branch) fail('not_found')
        if (!branch.active) fail('branch_inactive')
        if (branch.isDefault) return
        mainBranchOf(db, business.id).isDefault = false
        branch.isDefault = true
        store.write(db)
      },
    },

    items: {
      async list(branchId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const branch = readableBranch(db, business, user, branchId)
        return db.items
          .filter(
            (item) =>
              item.businessId === business.id &&
              !item.removedAt &&
              (item.active || user.role === 'owner'),
          )
          .map(toItem(db, branch.id))
          .sort((a, b) => a.name.localeCompare(b.name))
      },

      async costs() {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        return Object.fromEntries(
          db.itemCosts
            .filter((cost) => cost.businessId === business.id)
            .map((cost) => [cost.itemId, cost.costPrice]),
        )
      },

      async upsert(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner'])
        const name = cleanText(input.name)
        const category = optional(input.category, STOCK_LIMITS.categoryMax)
        const unit = optional(input.unit, STOCK_LIMITS.unitMax)
        const uses = Array.isArray(input.supplies) ? input.supplies : []
        if (
          !input.itemId ||
          !name ||
          name.length > STOCK_LIMITS.itemNameMax ||
          !isWholeIn(input.price, 0, STOCK_LIMITS.maxPrice) ||
          (input.costPrice !== null && !isWholeIn(input.costPrice, 0, STOCK_LIMITS.maxPrice)) ||
          (input.lowStockLevel !== null &&
            !isWholeIn(input.lowStockLevel, 0, STOCK_LIMITS.maxLowStockLevel)) ||
          !isWholeIn(input.openingQuantity, 0, STOCK_LIMITS.maxQuantity) ||
          typeof input.tracksOwnStock !== 'boolean' ||
          !validSupplyUses(uses)
        ) {
          fail('validation')
        }
        // Every supply must belong to this business and be in use (not archived).
        for (const use of uses) {
          const supply = db.supplies.find(
            (candidate) => candidate.id === use.supplyId && candidate.businessId === business.id,
          )
          if (!supply) fail('not_found')
          if (!supply.active) fail('item_archived')
        }

        const sameId = db.items.find((item) => item.id === input.itemId)
        // An id that belongs to another business is refused, never edited.
        if (sameId && sameId.businessId !== business.id) fail('conflict')
        // A deleted item kept for its past sales can't change.
        if (sameId?.removedAt) fail('not_found')
        // A new item's opening count only makes sense if it counts its own stock.
        // (When editing, the opening count is ignored anyway.)
        if (!sameId && !input.tracksOwnStock && input.openingQuantity > 0) fail('validation')
        const clash = db.items.find(
          (item) =>
            item.businessId === business.id &&
            item.id !== input.itemId &&
            !item.removedAt &&
            item.name.toLowerCase() === name.toLowerCase(),
        )
        if (clash) fail('item_name_taken')

        const at = now().toISOString()
        // A new item's opening count goes to the branch chosen (the main one by default).
        const openingBranch = sameId
          ? (db.branches.find(
              (branch) => branch.id === input.openingBranchId && branch.businessId === business.id,
            ) ?? mainBranchOf(db, business.id))
          : branchForAction(db, business, input.openingBranchId)
        let item = sameId
        if (item) {
          // A change to how stock is counted applies to new sales only, and is recorded.
          const before = { tracksOwnStock: item.tracksOwnStock, supplies: usesOf(db, item.id) }
          const after = {
            tracksOwnStock: input.tracksOwnStock,
            supplies: uses.map((use) => ({
              supplyId: use.supplyId,
              unitsPerSale: use.unitsPerSale,
            })),
          }
          if (!sameStockMode(before, after)) {
            db.stockModeChanges.push({
              id: `mode-${crypto.randomUUID()}`,
              businessId: business.id,
              itemId: item.id,
              changedBy: user.id,
              changedByName: user.displayName,
              changedAt: at,
              before,
              after,
            })
          }
          // Editing never changes quantity: that is what restocks and adjustments are for.
          Object.assign(item, {
            name,
            category,
            unit,
            price: input.price,
            tracksOwnStock: input.tracksOwnStock,
            lowStockLevel: input.lowStockLevel ?? item.lowStockLevel,
            updatedAt: at,
          })
        } else {
          item = {
            id: input.itemId,
            businessId: business.id,
            name,
            category,
            unit,
            price: input.price,
            tracksOwnStock: input.tracksOwnStock,
            lowStockLevel: input.lowStockLevel ?? business.defaultLowStockLevel,
            active: true,
            createdAt: at,
            updatedAt: at,
          }
          db.items.push(item)
          // The opening count is added; nothing is ever deducted from supplies here.
          if (input.openingQuantity > 0) {
            moveStock(
              db,
              business,
              user,
              openingBranch,
              { kind: 'item', record: item },
              'opening',
              input.openingQuantity,
            )
          }
        }

        const itemId = item.id
        db.itemSupplies = [
          ...db.itemSupplies.filter((use) => use.itemId !== itemId),
          ...uses.map((use) => ({
            itemId,
            supplyId: use.supplyId,
            businessId: business.id,
            unitsPerSale: use.unitsPerSale,
          })),
        ]
        db.itemCosts = db.itemCosts.filter((cost) => cost.itemId !== itemId)
        if (input.costPrice !== null) {
          db.itemCosts.push({ itemId, businessId: business.id, costPrice: input.costPrice })
        }
        store.write(db)
        return toItem(db, openingBranch.id)(item)
      },

      async archive(itemId) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const item = db.items.find(
          (candidate) => candidate.id === itemId && candidate.businessId === business.id,
        )
        if (!item || item.removedAt) fail('not_found')
        item.active = false
        item.updatedAt = now().toISOString()
        store.write(db)
      },

      async restore(itemId) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const item = db.items.find(
          (candidate) => candidate.id === itemId && candidate.businessId === business.id,
        )
        if (!item || item.removedAt) fail('not_found')
        item.active = true
        item.updatedAt = now().toISOString()
        store.write(db)
      },

      async delete(itemId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner'])
        const item = db.items.find(
          (candidate) => candidate.id === itemId && candidate.businessId === business.id,
        )
        if (!item || item.removedAt) fail('not_found')
        if (item.active) fail('archive_first')
        if (db.heldOrders.some((held) => held.lines.some((line) => line.itemId === itemId))) {
          fail('in_held_order')
        }
        if (transfersWith(db, { itemId }).some((transfer) => isOpenTransfer(transfer.status))) {
          fail('in_transfer')
        }
        // Sold, or ever moved between branches: its records stay.
        const sold =
          db.orders.some((order) => order.lines.some((line) => line.itemId === itemId)) ||
          db.stockMovements.some(
            (move) =>
              (move.itemId === itemId || move.sourceItemId === itemId) &&
              (move.type === 'sale' || move.type === 'void'),
          ) ||
          transfersWith(db, { itemId }).length > 0
        if (sold) {
          // Its sales stay on the books: it only leaves the lists. Stock left goes to 0.
          for (const row of db.branchStock.filter(
            (entry) => entry.itemId === itemId && entry.quantity > 0,
          )) {
            const branch = db.branches.find((candidate) => candidate.id === row.branchId)!
            moveStock(
              db,
              business,
              user,
              branch,
              { kind: 'item', record: item },
              'adjustment',
              -row.quantity,
              {
                reason: 'other',
                note: 'Deleted from the item list',
              },
            )
          }
          db.itemSupplies = db.itemSupplies.filter((use) => use.itemId !== itemId)
          item.removedAt = now().toISOString()
          store.write(db)
          return { outcome: 'removed' }
        }
        db.stockMovements = db.stockMovements.filter((move) => move.itemId !== itemId)
        db.stockModeChanges = db.stockModeChanges.filter((change) => change.itemId !== itemId)
        db.itemSupplies = db.itemSupplies.filter((use) => use.itemId !== itemId)
        db.branchStock = db.branchStock.filter((row) => row.itemId !== itemId)
        db.itemCosts = db.itemCosts.filter((cost) => cost.itemId !== itemId)
        db.items = db.items.filter((candidate) => candidate.id !== itemId)
        store.write(db)
        return { outcome: 'deleted' }
      },

      async renameCategory({ from, to }) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const old = cleanText(from)
        let next = cleanText(to)
        if (!old || (next?.length ?? 0) > STOCK_LIMITS.categoryMax) fail('validation')
        // Deleted items kept for their past sales keep their category.
        const mine = db.items.filter((item) => item.businessId === business.id && !item.removedAt)
        // An existing category of the new name keeps its own spelling.
        if (next) {
          const lower = next.toLowerCase()
          next =
            mine.find((item) => item.category !== old && item.category?.toLowerCase() === lower)
              ?.category ?? next
        }
        const changing = mine.filter((item) => item.category === old)
        if (changing.length === 0) fail('not_found')
        for (const item of changing) item.category = next
        store.write(db)
        return { changed: changing.length }
      },

      async stockModeChanges(itemId) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        return db.stockModeChanges
          .filter((change) => change.businessId === business.id && change.itemId === itemId)
          .sort((a, b) => b.changedAt.localeCompare(a.changedAt))
          .map((change) => ({
            id: change.id,
            changedAt: change.changedAt,
            changedByName: change.changedByName,
            before: {
              tracksOwnStock: change.before.tracksOwnStock,
              supplies: describeUses(db, change.before.supplies),
            },
            after: {
              tracksOwnStock: change.after.tracksOwnStock,
              supplies: describeUses(db, change.after.supplies),
            },
          }))
      },
    },

    supplies: {
      async list(branchId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const branch = readableBranch(db, business, user, branchId)
        return db.supplies
          .filter(
            (supply) =>
              supply.businessId === business.id &&
              !supply.removedAt &&
              (supply.active || user.role === 'owner'),
          )
          .map(toSupply(db, branch.id))
          .sort((a, b) => a.name.localeCompare(b.name))
      },

      async costs() {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        return Object.fromEntries(
          db.supplyCosts
            .filter((cost) => cost.businessId === business.id)
            .map((cost) => [cost.supplyId, cost.costPrice]),
        )
      },

      async upsert(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner'])
        const name = cleanText(input.name)
        const unit = optional(input.unit, SUPPLY_LIMITS.unitMax)
        if (
          !input.supplyId ||
          !name ||
          name.length > SUPPLY_LIMITS.nameMax ||
          (input.costPrice !== null && !isWholeIn(input.costPrice, 0, STOCK_LIMITS.maxPrice)) ||
          (input.lowStockLevel !== null &&
            !isWholeIn(input.lowStockLevel, 0, STOCK_LIMITS.maxLowStockLevel)) ||
          !isWholeIn(input.openingQuantity, 0, STOCK_LIMITS.maxQuantity)
        ) {
          fail('validation')
        }
        const sameId = db.supplies.find((supply) => supply.id === input.supplyId)
        if (sameId && sameId.businessId !== business.id) fail('conflict')
        if (sameId?.removedAt) fail('not_found')
        const clash = db.supplies.find(
          (supply) =>
            supply.businessId === business.id &&
            supply.id !== input.supplyId &&
            !supply.removedAt &&
            supply.name.toLowerCase() === name.toLowerCase(),
        )
        if (clash) fail('supply_name_taken')

        const at = now().toISOString()
        const openingBranch = sameId
          ? (db.branches.find(
              (branch) => branch.id === input.openingBranchId && branch.businessId === business.id,
            ) ?? mainBranchOf(db, business.id))
          : branchForAction(db, business, input.openingBranchId)
        let supply = sameId
        if (supply) {
          Object.assign(supply, {
            name,
            unit,
            lowStockLevel: input.lowStockLevel ?? supply.lowStockLevel,
            updatedAt: at,
          })
        } else {
          supply = {
            id: input.supplyId,
            businessId: business.id,
            name,
            unit,
            lowStockLevel: input.lowStockLevel ?? business.defaultLowStockLevel,
            active: true,
            createdAt: at,
            updatedAt: at,
          }
          db.supplies.push(supply)
          if (input.openingQuantity > 0) {
            moveStock(
              db,
              business,
              user,
              openingBranch,
              { kind: 'supply', record: supply },
              'opening',
              input.openingQuantity,
            )
          }
        }
        const supplyId = supply.id
        db.supplyCosts = db.supplyCosts.filter((cost) => cost.supplyId !== supplyId)
        if (input.costPrice !== null) {
          db.supplyCosts.push({ supplyId, businessId: business.id, costPrice: input.costPrice })
        }
        store.write(db)
        return toSupply(db, openingBranch.id)(supply)
      },

      async archive(supplyId) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const supply = db.supplies.find(
          (candidate) => candidate.id === supplyId && candidate.businessId === business.id,
        )
        if (!supply || supply.removedAt) fail('not_found')
        // Archiving a supply that items on sale still use would quietly stop them selling.
        const inUse = db.itemSupplies.some(
          (use) =>
            use.supplyId === supplyId &&
            db.items.some((item) => item.id === use.itemId && item.active),
        )
        if (inUse) fail('supply_in_use')
        supply.active = false
        supply.updatedAt = now().toISOString()
        store.write(db)
      },

      async restore(supplyId) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const supply = db.supplies.find(
          (candidate) => candidate.id === supplyId && candidate.businessId === business.id,
        )
        if (!supply || supply.removedAt) fail('not_found')
        supply.active = true
        supply.updatedAt = now().toISOString()
        store.write(db)
      },

      async delete(supplyId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner'])
        const supply = db.supplies.find(
          (candidate) => candidate.id === supplyId && candidate.businessId === business.id,
        )
        if (!supply || supply.removedAt) fail('not_found')
        if (supply.active) fail('archive_first')
        // Any item that still uses it, archived or not, keeps it.
        const usedBy = db.itemSupplies.filter((use) => use.supplyId === supplyId)
        if (usedBy.some((use) => !db.items.find((item) => item.id === use.itemId)?.removedAt)) {
          fail('supply_in_use')
        }
        const transfers = transfersWith(db, { supplyId })
        if (transfers.some((transfer) => isOpenTransfer(transfer.status))) fail('in_transfer')
        // Used by a sale, or ever moved between branches: its records stay.
        const used =
          db.stockMovements.some(
            (move) => move.supplyId === supplyId && (move.type === 'sale' || move.type === 'void'),
          ) || transfers.length > 0
        if (used) {
          for (const row of db.branchStock.filter(
            (entry) => entry.supplyId === supplyId && entry.quantity > 0,
          )) {
            const branch = db.branches.find((candidate) => candidate.id === row.branchId)!
            moveStock(
              db,
              business,
              user,
              branch,
              { kind: 'supply', record: supply },
              'adjustment',
              -row.quantity,
              {
                reason: 'other',
                note: 'Deleted from the supply list',
              },
            )
          }
          db.itemSupplies = db.itemSupplies.filter((use) => use.supplyId !== supplyId)
          supply.removedAt = now().toISOString()
          store.write(db)
          return { outcome: 'removed' }
        }
        db.stockMovements = db.stockMovements.filter((move) => move.supplyId !== supplyId)
        db.itemSupplies = db.itemSupplies.filter((use) => use.supplyId !== supplyId)
        db.branchStock = db.branchStock.filter((row) => row.supplyId !== supplyId)
        db.supplyCosts = db.supplyCosts.filter((cost) => cost.supplyId !== supplyId)
        db.supplies = db.supplies.filter((candidate) => candidate.id !== supplyId)
        store.write(db)
        return { outcome: 'deleted' }
      },
    },

    stock: {
      async restock(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (!input.clientId) fail('validation')

        // Already saved: a retry or a double tap. Nothing is added twice.
        const existing = db.restocks.find(
          (restock) => restock.businessId === business.id && restock.clientId === input.clientId,
        )
        if (existing) return { restockId: existing.id }

        const branch = branchForAction(db, business, input.branchId)
        requireAt(db, user, branch.id, 'stock')
        const today = todayKey(business)
        const supplier = optional(input.supplier, STOCK_LIMITS.supplierMax)
        const note = optional(input.note, STOCK_LIMITS.noteMax)
        if (
          !isDateKey(input.receivedOn) ||
          input.receivedOn > today ||
          input.receivedOn < addDays(today, -STOCK_LIMITS.restockMaxAgeDays) ||
          input.lines.length > STOCK_LIMITS.maxRestockLines ||
          restockLinesProblem(input.lines) !== null ||
          input.lines.some(
            (line) => line.unitCost !== null && !isWholeIn(line.unitCost, 0, STOCK_LIMITS.maxPrice),
          )
        ) {
          fail('validation')
        }

        // Each line is an item that counts its own stock, or a shared supply.
        const targets = input.lines.map((line) => stockTarget(db, business, line))

        const restockId = `restock-${crypto.randomUUID()}`
        db.restocks.push({
          id: restockId,
          businessId: business.id,
          branchId: branch.id,
          clientId: input.clientId,
          supplier,
          note,
          receivedOn: input.receivedOn,
          createdBy: user.id,
          createdByName: user.displayName,
          createdAt: now().toISOString(),
        })
        input.lines.forEach((line, index) => {
          moveStock(db, business, user, branch, targets[index]!, 'restock', line.quantity, {
            restockId,
            supplier,
            unitCost: line.unitCost,
            note,
          })
        })
        store.write(db)
        return { restockId }
      },

      async adjust(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const note = optional(input.note, STOCK_LIMITS.noteMax)
        if (
          !isAdjustReason(input.reason) ||
          !isWholeIn(input.countedQuantity, 0, STOCK_LIMITS.maxQuantity) ||
          !Number.isInteger(input.expectedQuantity) ||
          (input.reason === 'other' && !note)
        ) {
          fail('validation')
        }
        const branch = branchForAction(db, business, input.branchId)
        requireAt(db, user, branch.id, 'stock')
        const target = stockTarget(db, business, input, { allowArchived: true })
        const key: StockKey =
          target.kind === 'item' ? { itemId: target.record.id } : { supplyId: target.record.id }
        const current = quantityAt(db, branch.id, key)
        // The count was made against a different number: someone sold or restocked meanwhile.
        if (current !== input.expectedQuantity) fail('conflict', { quantity: current })
        if (input.countedQuantity === current) fail('validation')

        moveStock(
          db,
          business,
          user,
          branch,
          target,
          'adjustment',
          input.countedQuantity - current,
          { reason: input.reason, note },
        )
        store.write(db)
        return { quantity: quantityAt(db, branch.id, key) }
      },

      async movements(filter) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        // Only the branches whose stock this person may see.
        const visible = branchIdsWhere(db, user, 'view_stock')
        if (visible.length === 0) fail('permission_denied')
        const rows = db.stockMovements
          .filter(
            (move) =>
              move.businessId === business.id &&
              visible.includes(move.branchId) &&
              (!filter.branchId || move.branchId === filter.branchId) &&
              (!filter.itemId || move.itemId === filter.itemId) &&
              (!filter.supplyId || move.supplyId === filter.supplyId) &&
              (!filter.type || move.type === filter.type) &&
              (!filter.from || move.dateKey >= filter.from) &&
              (!filter.to || move.dateKey <= filter.to) &&
              (!filter.userId || move.createdBy === filter.userId),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
          .map((move) => toMovement(db, move))
        return page(rows, filter.offset, filter.limit)
      },
    },

    transfers: {
      async branches() {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (user.role !== 'owner' && !roleCan(roleOf(user), 'view_stock')) {
          fail('permission_denied')
        }
        return db.branches
          .filter((branch) => branch.businessId === business.id)
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
          .map((branch) => ({
            id: branch.id,
            name: branch.name,
            active: branch.active,
            isDefault: branch.isDefault,
          }))
      },

      async list(filter) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        // Transfers from or to the branches whose stock this person may see.
        const visible = branchIdsWhere(db, user, 'view_stock')
        if (visible.length === 0) fail('permission_denied')
        const rows = db.transfers
          .filter(
            (transfer) =>
              transfer.businessId === business.id &&
              (visible.includes(transfer.fromBranchId) || visible.includes(transfer.toBranchId)) &&
              (!filter.branchId ||
                transfer.fromBranchId === filter.branchId ||
                transfer.toBranchId === filter.branchId) &&
              (!filter.status ||
                (filter.status === 'open'
                  ? isOpenTransfer(transfer.status)
                  : transfer.status === filter.status)),
          )
          .sort((a, b) => b.number - a.number)
          .map(toTransfer)
        return page(rows, filter.offset, filter.limit)
      },

      async get(transferId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        return toTransfer(visibleTransfer(db, business, user, transferId))
      },

      async create(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (!input.clientId) fail('validation')
        // Already saved: a retry or a double tap makes nothing twice.
        const existing = db.transfers.find(
          (transfer) => transfer.businessId === business.id && transfer.clientId === input.clientId,
        )
        if (existing) return toTransfer(existing)

        const note = optional(input.note, TRANSFER_LIMITS.noteMax)
        if (
          !input.fromBranchId ||
          !input.toBranchId ||
          input.fromBranchId === input.toBranchId ||
          transferLinesProblem(input.lines) !== null
        ) {
          fail('validation')
        }
        const from = branchForAction(db, business, input.fromBranchId)
        const to = branchForAction(db, business, input.toBranchId)
        // Either branch may start it: the sender, or the branch asking for stock.
        if (user.role !== 'owner') {
          const allowed = branchIdsWhere(db, user, 'stock')
          if (!allowed.includes(from.id) && !allowed.includes(to.id)) fail('permission_denied')
        }
        const targets = input.lines.map((line) => stockTarget(db, business, line))

        const at = now().toISOString()
        const transfer: MockTransfer = {
          id: `transfer-${crypto.randomUUID()}`,
          businessId: business.id,
          number: db.transfers.filter((entry) => entry.businessId === business.id).length + 1,
          clientId: input.clientId,
          fromBranchId: from.id,
          toBranchId: to.id,
          status: 'pending',
          note,
          discrepancyNote: null,
          createdBy: user.id,
          createdByName: user.displayName,
          createdAt: at,
          dispatchedByName: null,
          dispatchedAt: null,
          receivedByName: null,
          receivedAt: null,
          cancelledByName: null,
          cancelledAt: null,
          lines: input.lines.map((line, index) => ({
            id: `transfer-line-${crypto.randomUUID()}`,
            itemId: line.itemId ?? null,
            supplyId: line.supplyId ?? null,
            name: targets[index]!.record.name,
            quantityRequested: line.quantity,
            quantityDispatched: null,
            quantityReceived: null,
          })),
        }
        db.transfers.push(transfer)
        store.write(db)
        return toTransfer(transfer)
      },

      async dispatch(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const transfer = visibleTransfer(db, business, user, input.transferId)
        requireAt(db, user, transfer.fromBranchId, 'stock')
        // Sent already (a double tap): nothing moves twice.
        if (transfer.status === 'in_transit' || transfer.status === 'received') {
          return toTransfer(transfer)
        }
        if (transfer.status === 'cancelled') fail('transfer_cancelled')
        const from = branchForAction(db, business, transfer.fromBranchId)
        branchForAction(db, business, transfer.toBranchId)
        const sent =
          input.lines ??
          transfer.lines.map((line) => ({ lineId: line.id, quantity: line.quantityRequested }))
        if (dispatchProblem(transfer.lines, sent) !== null) fail('validation')
        const quantities = new Map(sent.map((entry) => [entry.lineId, entry.quantity]))

        // Enough at the sending branch for every line, or nothing is sent.
        const problems = transfer.lines
          .map((line) => {
            const key: StockKey = line.itemId
              ? { itemId: line.itemId }
              : { supplyId: line.supplyId! }
            const available = quantityAt(db, from.id, key)
            const quantity = quantities.get(line.id) ?? 0
            return { ...key, name: line.name, requested: quantity, available }
          })
          .filter((problem) => problem.requested > problem.available)
        if (problems.length > 0) fail('insufficient_stock', { problems })

        for (const line of transfer.lines) {
          const quantity = quantities.get(line.id) ?? 0
          line.quantityDispatched = quantity
          if (quantity === 0) continue
          moveStock(db, business, user, from, transferTarget(db, line), 'transfer_out', -quantity, {
            transferId: transfer.id,
          })
        }
        transfer.status = 'in_transit'
        transfer.dispatchedByName = user.displayName
        transfer.dispatchedAt = now().toISOString()
        store.write(db)
        return toTransfer(transfer)
      },

      async receive(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const transfer = visibleTransfer(db, business, user, input.transferId)
        requireAt(db, user, transfer.toBranchId, 'stock')
        // Received already (a double tap): nothing is added twice.
        if (transfer.status === 'received') return toTransfer(transfer)
        if (transfer.status === 'cancelled') fail('transfer_cancelled')
        if (transfer.status === 'pending') fail('transfer_not_dispatched')
        const to = branchForAction(db, business, transfer.toBranchId)
        if (receiveProblem(transfer.lines, input.lines, input.discrepancyNote) !== null) {
          fail('validation')
        }
        const quantities = new Map(input.lines.map((entry) => [entry.lineId, entry.quantity]))
        const short = transfer.lines.some(
          (line) => (quantities.get(line.id) ?? 0) < (line.quantityDispatched ?? 0),
        )

        for (const line of transfer.lines) {
          const quantity = quantities.get(line.id) ?? 0
          line.quantityReceived = quantity
          if (quantity === 0) continue
          moveStock(db, business, user, to, transferTarget(db, line), 'transfer_in', quantity, {
            transferId: transfer.id,
          })
        }
        transfer.status = 'received'
        transfer.discrepancyNote = short
          ? optional(input.discrepancyNote, TRANSFER_LIMITS.discrepancyNoteMax)
          : null
        transfer.receivedByName = user.displayName
        transfer.receivedAt = now().toISOString()
        store.write(db)
        return toTransfer(transfer)
      },

      async cancel(transferId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const transfer = visibleTransfer(db, business, user, transferId)
        if (user.role !== 'owner') {
          const allowed = branchIdsWhere(db, user, 'stock')
          if (!allowed.includes(transfer.fromBranchId) && !allowed.includes(transfer.toBranchId)) {
            fail('permission_denied')
          }
        }
        if (transfer.status === 'cancelled') return toTransfer(transfer)
        if (transfer.status !== 'pending') fail('transfer_dispatched')
        transfer.status = 'cancelled'
        transfer.cancelledByName = user.displayName
        transfer.cancelledAt = now().toISOString()
        store.write(db)
        return toTransfer(transfer)
      },
    },

    reports: {
      async dashboard(branchId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const today = todayKey(business)
        // One branch, or every branch together; low stock is a branch's (the main one for all).
        const branch = reportBranch(db, business, user, branchId)
        const stockBranch = branch ?? mainBranchOf(db, business.id)
        const orders = db.orders.filter(
          (order) => order.businessId === business.id && (!branch || order.branchId === branch.id),
        )
        const items = db.items.filter((item) => item.businessId === business.id && !item.removedAt)
        const supplies = db.supplies.filter(
          (supply) => supply.businessId === business.id && !supply.removedAt,
        )
        const lowIds = new Set(
          lowStockItems(items.map((item) => itemAt(db, item, stockBranch.id))).map(
            (item) => item.id,
          ),
        )
        const lowSupplyIds = new Set(
          lowSupplies(supplies.map((supply) => supplyAt(db, supply, stockBranch.id))).map(
            (supply) => supply.id,
          ),
        )
        const byQuantity = (a: { quantity: number; name: string }, b: typeof a) =>
          a.quantity - b.quantity || a.name.localeCompare(b.name)
        return {
          today: summarizeDay(orders, today),
          yesterday: summarizeDay(orders, addDays(today, -1)),
          topItemsToday: itemSales(orders, (order) => order.dateKey === today).slice(0, 5),
          lowStock: items
            .filter((item) => lowIds.has(item.id))
            .map(toItem(db, stockBranch.id))
            .sort(byQuantity),
          lowSupplies: supplies
            .filter((supply) => lowSupplyIds.has(supply.id))
            .map(toSupply(db, stockBranch.id))
            .sort(byQuantity),
        }
      },

      async summary(range, branchId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (!isValidRange(range)) fail('validation')
        const branch = reportBranch(db, business, user, branchId)
        // Cost prices are the owner's alone: without them there is no stock value.
        const owner = user.role === 'owner'
        const costs = Object.fromEntries(
          db.itemCosts
            .filter((cost) => owner && cost.businessId === business.id)
            .map((cost) => [cost.itemId, cost.costPrice]),
        )
        // Stock now: at the branch, or across every branch.
        const stockOf = (key: StockKey) =>
          branch ? quantityAt(db, branch.id, key) : quantityEverywhere(db, key)
        return buildSalesReport(
          db.orders.filter(
            (order) =>
              order.businessId === business.id && (!branch || order.branchId === branch.id),
          ),
          range,
          // What is true now: the item and supply lists, as everywhere else.
          db.items
            .filter((item) => item.businessId === business.id && !item.removedAt)
            .map((item) => ({ ...item, quantity: stockOf({ itemId: item.id }) })),
          costs,
          {
            supplies: db.supplies
              .filter((supply) => supply.businessId === business.id && !supply.removedAt)
              .map((supply) => ({ ...supply, quantity: stockOf({ supplyId: supply.id }) })),
            costs: Object.fromEntries(
              db.supplyCosts
                .filter((cost) => owner && cost.businessId === business.id)
                .map((cost) => [cost.supplyId, cost.costPrice]),
            ),
            sales: db.stockMovements.filter(
              (move) =>
                move.businessId === business.id && move.supplyId !== null && move.type === 'sale',
            ) as SupplySaleFact[],
          },
        )
      },

      async exportOrders(range, branchId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (!isValidRange(range)) fail('validation')
        const branch = reportBranch(db, business, user, branchId)
        const matching = db.orders
          .filter(
            (order) =>
              order.businessId === business.id &&
              (!branch || order.branchId === branch.id) &&
              inRange(order.dateKey, range),
          )
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        return {
          orders: matching.slice(0, EXPORT_MAX_ORDERS).map(toOrder),
          truncated: matching.length > EXPORT_MAX_ORDERS,
        }
      },
    },

    business: {
      async get() {
        const db = await begin()
        const { business } = requireMember(db, ['owner', 'staff'])
        return toSettings(business)
      },

      async update(input) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        const name = cleanText(input.name)
        const currency = input.currencyCode.trim().toUpperCase()
        let currencyKnown = true
        try {
          new Intl.NumberFormat('en', { style: 'currency', currency })
        } catch {
          currencyKnown = false
        }
        if (
          !name ||
          name.length < LIMITS.businessNameMin ||
          name.length > LIMITS.businessNameMax ||
          !/^[A-Z]{3}$/.test(currency) ||
          !currencyKnown ||
          !isValidTimeZone(input.timezone) ||
          !isWholeIn(input.defaultLowStockLevel, 0, STOCK_LIMITS.maxLowStockLevel) ||
          (typeof input.logo === 'string' && !isLogoDataUrl(input.logo))
        ) {
          fail('validation')
        }
        const watermark = cleanWatermark(input.watermark)
        if (!watermark) fail('validation')
        Object.assign(business, {
          name,
          currencyCode: currency,
          timezone: input.timezone,
          address: optional(input.address, 200),
          phone: optional(input.phone, LIMITS.phoneMax),
          receiptFooter: optional(input.receiptFooter, 200),
          defaultLowStockLevel: input.defaultLowStockLevel,
          ...(input.logo === undefined ? {} : { logoUrl: input.logo }),
          watermark,
        })
        store.write(db)
        return toSettings(business)
      },
    },

    orders: {
      async create(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (!input.clientOrderId) fail('validation')

        // Already confirmed: a retry or a double tap. Return the same order.
        const existing = db.orders.find(
          (order) =>
            order.businessId === business.id && order.clientOrderId === input.clientOrderId,
        )
        if (existing) return toOrder(existing)

        if (input.paymentConfirmed !== true) fail('payment_not_confirmed')
        if (!isPaymentMethod(input.paymentMethod)) fail('validation')
        const lines = cartFrom(input.lines)
        const customerName = optional(input.customerName, ORDER_LIMITS.customerNameMax)
        const customerPhone = optional(input.customerPhone, ORDER_LIMITS.customerPhoneMax)
        const paymentReference = optional(input.paymentReference, ORDER_LIMITS.paymentReferenceMax)
        const note = optional(input.note, ORDER_LIMITS.noteMax)
        const branch = branchForAction(db, business, input.branchId)
        requireAt(db, user, branch.id, 'sell')

        // Names and prices come from the item list now, never from the cart.
        const records = new Map(
          db.items.filter((item) => item.businessId === business.id).map((item) => [item.id, item]),
        )
        const itemsById = new Map(
          [...records.values()].map((item) => [item.id, sellableFacts(db, item, branch.id)]),
        )
        const supplies = suppliesAt(db, business.id, branch.id)
        // This branch's own stock can refuse; its shared supplies give what is counted and stop at 0.
        const check = checkOrder(lines, itemsById, supplies)
        if (!check.ok) {
          if (check.reason === 'item_unavailable') fail('item_unavailable', { names: check.names })
          fail('insufficient_stock', { problems: check.problems })
        }

        const stamp = now()
        const at = stamp.toISOString()
        const day = dateKey(stamp, business.timezone)
        business.orderCounter += 1
        const order: MockOrder = {
          id: `order-${crypto.randomUUID()}`,
          businessId: business.id,
          branchId: branch.id,
          orderNumber: business.orderCounter,
          clientOrderId: input.clientOrderId,
          staffId: user.id,
          staffName: user.displayName,
          total: check.total,
          paymentMethod: input.paymentMethod,
          paymentReference,
          paymentConfirmedBy: user.id,
          paymentConfirmedByName: user.displayName,
          paymentConfirmedAt: at,
          customerName,
          customerPhone,
          note,
          status: 'completed',
          dateKey: day,
          createdAt: at,
          voidedAt: null,
          voidedBy: null,
          voidedByName: null,
          voidReason: null,
          lines: check.lines,
        }

        // Own stock goes down for items that count it, each line in the ledger.
        for (const line of check.lines) {
          const item = records.get(line.itemId)!
          if (!item.tracksOwnStock) continue
          moveStock(
            db,
            business,
            user,
            branch,
            { kind: 'item', record: item },
            'sale',
            -line.quantity,
            { orderId: order.id },
          )
        }
        // Every supply deduction is its own ledger entry, linked to the order and the item.
        // A supply that has run out gives nothing, so it has no entry.
        for (const deduction of check.supplyDeductions) {
          const supply = db.supplies.find((candidate) => candidate.id === deduction.supplyId)!
          const item = records.get(deduction.itemId)!
          moveStock(
            db,
            business,
            user,
            branch,
            { kind: 'supply', record: supply },
            'sale',
            -deduction.quantity,
            {
              orderId: order.id,
              sourceItemId: item.id,
              sourceItemName: item.name,
            },
          )
        }

        // A confirmed hold is removed in the same step.
        if (input.heldOrderId) {
          db.heldOrders = db.heldOrders.filter(
            (held) =>
              !(
                held.id === input.heldOrderId &&
                held.businessId === business.id &&
                (user.role === 'owner' || held.staffId === user.id)
              ),
          )
        }

        db.orders.push(order)
        store.write(db)
        return toOrder(order)
      },

      async createOffline(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (!input.clientOrderId) fail('validation')

        // Sent before (a retry, or the online request got through after all).
        const existing = db.orders.find(
          (order) =>
            order.businessId === business.id && order.clientOrderId === input.clientOrderId,
        )
        if (existing) return toOrder(existing)

        const sold = offlineSaleTime(input.soldAt, now())
        if (
          !sold ||
          !isOfflineRef(input.offlineRef) ||
          !isPaymentMethod(input.paymentMethod) ||
          !validOfflineLines(input.lines)
        ) {
          fail('validation')
        }
        const customerName = optional(input.customerName, ORDER_LIMITS.customerNameMax)
        const customerPhone = optional(input.customerPhone, ORDER_LIMITS.customerPhoneMax)
        const paymentReference = optional(input.paymentReference, ORDER_LIMITS.paymentReferenceMax)
        const note = optional(input.note, ORDER_LIMITS.noteMax)

        // The branch must be this business's; it may have closed since: the sale happened there.
        const branch =
          input.branchId === null || input.branchId === undefined
            ? mainBranchOf(db, business.id)
            : db.branches.find(
                (candidate) =>
                  candidate.id === input.branchId && candidate.businessId === business.id,
              )
        if (!branch) fail('validation')
        // The person must have been able to sell there when the sale was made,
        // so a later change can't block a genuine sale, or move it.
        if (!couldSellAt(db, user, branch, sold.at)) fail('permission_denied')

        // Every item must be this business's, on sale or not: the sale happened.
        const records = new Map(
          db.items.filter((item) => item.businessId === business.id).map((item) => [item.id, item]),
        )
        if (input.lines.some((line) => !records.has(line.itemId))) fail('validation')

        const flags = new Set<OfflineFlag>()
        if (sold.clockAdjusted) flags.add('clock_adjusted')
        if (input.lines.some((line) => records.get(line.itemId)!.price !== line.unitPrice)) {
          flags.add('price_changed')
        }

        const at = sold.at.toISOString()
        const day = dateKey(sold.at, business.timezone)
        business.orderCounter += 1
        const lines = input.lines.map((line) => ({
          itemId: line.itemId,
          name: cleanText(line.name)!,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          lineTotal: line.unitPrice * line.quantity,
        }))
        const order: MockOrder = {
          id: `order-${crypto.randomUUID()}`,
          businessId: business.id,
          branchId: branch.id,
          orderNumber: business.orderCounter,
          clientOrderId: input.clientOrderId,
          staffId: user.id,
          staffName: user.displayName,
          total: lines.reduce((sum, line) => sum + line.lineTotal, 0),
          paymentMethod: input.paymentMethod,
          paymentReference,
          paymentConfirmedBy: user.id,
          paymentConfirmedByName: user.displayName,
          paymentConfirmedAt: at,
          customerName,
          customerPhone,
          note,
          status: 'completed',
          dateKey: day,
          createdAt: at,
          voidedAt: null,
          voidedBy: null,
          voidedByName: null,
          voidReason: null,
          lines,
          offlineRef: input.offlineRef,
          offlineFlags: [],
        }

        // Own stock gives what it has and stops at 0; a shortfall is flagged.
        for (const line of lines) {
          const item = records.get(line.itemId)!
          if (!item.tracksOwnStock) continue
          const have = quantityAt(db, branch.id, { itemId: item.id })
          const taken = Math.min(line.quantity, Math.max(0, have))
          if (taken < line.quantity) flags.add('stock_short')
          if (taken > 0) {
            moveStock(db, business, user, branch, { kind: 'item', record: item }, 'sale', -taken, {
              orderId: order.id,
              dateKey: day,
            })
          }
        }
        // Shared supplies, as for any sale: what is counted, stopping at 0.
        const itemsById = new Map(
          [...records.values()].map((item) => [item.id, sellableFacts(db, item, branch.id)]),
        )
        const supplies = suppliesAt(db, business.id, branch.id)
        for (const deduction of supplyDeductions(lines, itemsById, supplies)) {
          const item = records.get(deduction.itemId)!
          moveStock(
            db,
            business,
            user,
            branch,
            {
              kind: 'supply',
              record: db.supplies.find((candidate) => candidate.id === deduction.supplyId)!,
            },
            'sale',
            -deduction.quantity,
            { orderId: order.id, sourceItemId: item.id, sourceItemName: item.name, dateKey: day },
          )
        }

        order.offlineFlags = OFFLINE_FLAGS.filter((flag) => flags.has(flag))
        db.orders.push(order)
        store.write(db)
        return toOrder(order)
      },

      async listMine() {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const today = todayKey(business)
        return db.orders
          .filter(
            (order) =>
              order.businessId === business.id &&
              order.staffId === user.id &&
              order.dateKey === today,
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(toOrder)
      },

      async get(orderId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const order = db.orders.find(
          (candidate) => candidate.id === orderId && candidate.businessId === business.id,
        )
        // Staff open their own orders from today, and those of branches whose sales they may see.
        if (
          !order ||
          (user.role === 'staff' &&
            (order.staffId !== user.id || order.dateKey !== todayKey(business)) &&
            !branchIdsWhere(db, user, 'view_sales').includes(order.branchId))
        ) {
          fail('not_found')
        }
        return toOrder(order)
      },

      async list(filter) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        if (!isDateKey(filter.from) || !isDateKey(filter.to) || filter.from > filter.to) {
          fail('validation')
        }
        // Only the branches whose sales this person may see.
        const visible = branchIdsWhere(db, user, 'view_sales')
        if (visible.length === 0) fail('permission_denied')
        const searchNumber = filter.search?.replace(/[#\s]/g, '')
        const wanted = searchNumber ? Number.parseInt(searchNumber, 10) : null
        const rows = db.orders
          .filter(
            (order) =>
              order.businessId === business.id &&
              visible.includes(order.branchId) &&
              order.dateKey >= filter.from &&
              order.dateKey <= filter.to &&
              (!filter.branchId || order.branchId === filter.branchId) &&
              (!filter.staffId || order.staffId === filter.staffId) &&
              (!filter.status || order.status === filter.status) &&
              (!filter.paymentMethod || order.paymentMethod === filter.paymentMethod) &&
              (wanted === null || Number.isNaN(wanted) || order.orderNumber === wanted),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(toOrder)
        return page(rows, filter.offset, filter.limit)
      },

      async void({ orderId, reason }) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const order = db.orders.find(
          (candidate) => candidate.id === orderId && candidate.businessId === business.id,
        )
        if (!order) fail('not_found')
        const why = cleanText(reason)
        if (!why || why.length > STOCK_LIMITS.voidReasonMax) fail('validation')
        if (order.status !== 'completed') fail('conflict')
        requireAt(db, user, order.branchId, 'void')

        // Stock goes back by reversing this order's own sale entries, items and supplies
        // alike, so a later change to what an item uses never corrupts an old order.
        const sales = db.stockMovements.filter(
          (move) => move.orderId === order.id && move.type === 'sale',
        )
        for (const sale of sales) {
          const target: StockTarget | null = sale.itemId
            ? (() => {
                const item = db.items.find((candidate) => candidate.id === sale.itemId)
                return item ? { kind: 'item' as const, record: item } : null
              })()
            : (() => {
                const supply = db.supplies.find((candidate) => candidate.id === sale.supplyId)
                return supply ? { kind: 'supply' as const, record: supply } : null
              })()
          const branch = db.branches.find((candidate) => candidate.id === sale.branchId)
          if (!target || !branch) continue
          // Back to the branch it was taken from.
          moveStock(db, business, user, branch, target, 'void', -sale.delta, {
            orderId: order.id,
            sourceItemId: sale.sourceItemId,
            sourceItemName: sale.sourceItemName,
          })
        }
        Object.assign(order, {
          status: 'voided',
          voidedAt: now().toISOString(),
          voidedBy: user.id,
          voidedByName: user.displayName,
          voidReason: why,
        })
        store.write(db)
        return toOrder(order)
      },
    },

    held: {
      async list() {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const visible = branchIdsWhere(db, user, 'view_sales')
        return db.heldOrders
          .filter(
            (held) =>
              held.businessId === business.id &&
              (held.staffId === user.id || visible.includes(held.branchId)),
          )
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map((held) => toHeldOrder(db, held))
      },

      async save(input) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const lines = cartFrom(input.lines)
        const customerName = optional(input.customerName, ORDER_LIMITS.customerNameMax)
        const customerPhone = optional(input.customerPhone, ORDER_LIMITS.customerPhoneMax)
        const note = optional(input.note, ORDER_LIMITS.noteMax)

        const names = lines.flatMap((line) => {
          const item = db.items.find(
            (candidate) => candidate.id === line.itemId && candidate.businessId === business.id,
          )
          return item?.active ? [] : [item?.name ?? 'An item']
        })
        if (names.length > 0) fail('item_unavailable', { names })

        const at = now().toISOString()
        let held: MockHeldOrder | undefined
        if (input.heldOrderId) {
          held = db.heldOrders.find(
            (candidate) =>
              candidate.id === input.heldOrderId &&
              candidate.businessId === business.id &&
              (user.role === 'owner' || candidate.staffId === user.id),
          )
        }
        if (held) {
          // An edited hold keeps its branch.
          requireAt(db, user, held.branchId, 'sell')
          Object.assign(held, { lines, customerName, customerPhone, note, updatedAt: at })
        } else {
          const branch = branchForAction(db, business, input.branchId)
          requireAt(db, user, branch.id, 'sell')
          held = {
            id: `held-${crypto.randomUUID()}`,
            businessId: business.id,
            branchId: branch.id,
            staffId: user.id,
            staffName: user.displayName,
            customerName,
            customerPhone,
            note,
            createdAt: at,
            updatedAt: at,
            lines,
          }
          db.heldOrders.push(held)
        }
        store.write(db)
        return toHeldOrder(db, held)
      },

      async discard(heldOrderId) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const held = db.heldOrders.find(
          (candidate) =>
            candidate.id === heldOrderId &&
            candidate.businessId === business.id &&
            (user.role === 'owner' || candidate.staffId === user.id),
        )
        if (!held) fail('not_found')
        db.heldOrders = db.heldOrders.filter((candidate) => candidate.id !== held.id)
        store.write(db)
      },
    },

    staff: {
      async list() {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const everyone = db.users.filter(
          (person) => person.businessId === business.id && person.role === 'staff',
        )
        if (user.role === 'owner') {
          return everyone
            .map((person) => toStaffMember(db, person))
            .sort((a, b) => a.displayName.localeCompare(b.displayName))
        }
        // Managers see the staff at their branches, and only those branches.
        const theirs = branchIdsWhere(db, user, 'manage_staff')
        if (theirs.length === 0) fail('permission_denied')
        return everyone
          .map((person) => toStaffMember(db, person, theirs))
          .filter((member) => member.branchIds.length > 0)
          .sort((a, b) => a.displayName.localeCompare(b.displayName))
      },

      async create(input) {
        const db = await begin()
        const { user: owner, business } = requireMember(db, ['owner'])
        const username = normalizeUsername(input.username)
        const displayName = cleanText(input.displayName)

        if (!isValidUsername(username)) fail('username_invalid')
        if (!displayName || displayName.length > LIMITS.displayNameMax) fail('validation')
        if (input.password.length < PASSWORD_MIN || input.password.length > PASSWORD_MAX) {
          fail('weak_password')
        }
        if (input.staffRole !== undefined && !isStaffRole(input.staffRole)) fail('validation')
        if (
          db.users.some((user) => user.businessId === business.id && user.username === username)
        ) {
          fail('username_taken')
        }
        const branchIds = staffBranchChoice(
          db,
          business,
          input.branchIds ?? [mainBranchOf(db, business.id).id],
          null,
        )

        const salt = newSalt()
        const at = now().toISOString()
        const staff: MockUser = {
          id: `user-${crypto.randomUUID()}`,
          role: 'staff',
          staffRole: input.staffRole ?? 'sales',
          businessId: business.id,
          email: null,
          username,
          displayName,
          active: true,
          passwordSalt: salt,
          passwordHash: await hashPassword(input.password, salt),
          createdAt: at,
          createdBy: owner.id,
          lastLoginAt: null,
        }
        db.users.push(staff)
        placeStaff(db, business, staff, branchIds, owner)
        store.write(db)
        return toStaffMember(db, staff)
      },

      async resetPassword({ staffId, newPassword }) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const staff = manageableStaff(db, user, business, staffId)
        if (newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX)
          fail('weak_password')
        const salt = newSalt()
        staff.passwordSalt = salt
        staff.passwordHash = await hashPassword(newPassword, salt)
        store.write(db)
      },

      async setActive({ staffId, active }) {
        const db = await begin()
        const { user, business } = requireMember(db, ['owner', 'staff'])
        const staff = manageableStaff(db, user, business, staffId)
        staff.active = active
        store.write(db)
        return toStaffMember(
          db,
          staff,
          user.role === 'owner' ? undefined : branchIdsWhere(db, user, 'manage_staff'),
        )
      },

      async setRole({ staffId, staffRole }) {
        const db = await begin()
        const { business } = requireMember(db, ['owner'])
        if (!isStaffRole(staffRole)) fail('validation')
        const staff = db.users.find(
          (person) =>
            person.id === staffId && person.businessId === business.id && person.role === 'staff',
        )
        if (!staff) fail('not_found')
        if ((staff.staffRole ?? 'sales') !== staffRole) {
          staff.staffRole = staffRole
          staff.staffRoleChangedAt = now().toISOString()
          store.write(db)
        }
        return toStaffMember(db, staff)
      },

      async setBranches({ staffId, branchIds }) {
        const db = await begin()
        const { user: owner, business } = requireMember(db, ['owner'])
        const staff = db.users.find(
          (person) =>
            person.id === staffId && person.businessId === business.id && person.role === 'staff',
        )
        const wanted = staffBranchChoice(db, business, branchIds, staff ?? null)
        if (!staff) fail('not_found')
        placeStaff(db, business, staff, wanted, owner)
        store.write(db)
        return toStaffMember(db, staff)
      },
    },

    admin: {
      async listBusinesses() {
        const db = await begin()
        requireDeveloper(db)
        return db.businesses
          .map((business) => toAdminBusiness(db, business))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      },

      async getBusiness(businessId) {
        const db = await begin()
        requireDeveloper(db)
        const business = businessOf(db, businessId)
        if (!business) fail('not_found')
        const detail: AdminBusinessDetail = {
          ...toAdminBusiness(db, business),
          activeStaffCount: db.users.filter(
            (user) => user.businessId === business.id && user.role === 'staff' && user.active,
          ).length,
          orderCount: db.orders.filter((order) => order.businessId === business.id).length,
          orderCountToday: db.orders.filter(
            (order) => order.businessId === business.id && order.dateKey === todayKey(business),
          ).length,
          phone: business.phone,
          timezone: business.timezone,
          currencyCode: business.currencyCode,
          branchesEnabled: business.branchesEnabled,
          maxBranches: business.maxBranches,
          openBranchCount: db.branches.filter(
            (branch) => branch.businessId === business.id && branch.active,
          ).length,
        }
        return detail
      },

      async platformCounts() {
        const db = await begin()
        requireDeveloper(db)
        const filters = db.businesses.map((business) =>
          accessFilterFor(accessFacts(business), now()),
        )
        return {
          businesses: db.businesses.length,
          suspended: db.businesses.filter((business) => business.status === 'suspended').length,
          endingSoon: filters.filter((filter) => filter === 'ending_soon').length,
          accessEnded: filters.filter((filter) => filter === 'ended').length,
          staff: db.users.filter((user) => user.role === 'staff').length,
          unusedCodes: db.activationCodes.filter((code) => codeStatus(code, now()) === 'unused')
            .length,
        }
      },

      async setBusinessStatus({ businessId, status, reason }) {
        const db = await begin()
        requireDeveloper(db)
        const business = businessOf(db, businessId)
        if (!business) fail('not_found')
        const cleanReason = cleanText(reason)
        if (
          (status !== 'active' && status !== 'suspended') ||
          (status === 'suspended' && !cleanReason) ||
          (cleanReason?.length ?? 0) > LIMITS.reasonMax
        ) {
          fail('validation')
        }
        business.status = status
        business.suspendedAt = status === 'suspended' ? now().toISOString() : null
        business.suspendedReason = status === 'suspended' ? cleanReason : null
        store.write(db)
      },

      async extendAccess({ businessId, days }) {
        const db = await begin()
        requireDeveloper(db)
        const business = businessOf(db, businessId)
        if (!business) fail('not_found')
        if (days !== null && !isValidAccessDays(days)) fail('validation')
        business.accessEndsAt = extendAccessEnd(business.accessEndsAt, days, now())
        store.write(db)
        return { accessEndsAt: business.accessEndsAt }
      },

      async createOwnerResetLink(businessId) {
        const db = await begin()
        requireDeveloper(db)
        const business = businessOf(db, businessId)
        const owner = business && db.users.find((user) => user.id === business.ownerId)
        if (!business || !owner?.email) fail('not_found')
        const token = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('')
        return {
          // A clearly fake address: in demo mode nothing is reset.
          url: `https://reset.demo.invalid/${token}`,
          expiresAt: new Date(now().getTime() + HOUR).toISOString(),
          ownerEmail: owner.email,
          simulated: true,
        }
      },

      async setBranchLimits({ businessId, enabled, maxBranches }) {
        const db = await begin()
        requireDeveloper(db)
        if (typeof enabled !== 'boolean' || !isValidMaxBranches(maxBranches)) fail('validation')
        const business = businessOf(db, businessId)
        if (!business) fail('not_found')
        // Lowering the limit closes nothing; it stops new branches opening.
        business.branchesEnabled = enabled
        business.maxBranches = maxBranches
        store.write(db)
      },

      async listActivationCodes() {
        const db = await begin()
        requireDeveloper(db)
        return db.activationCodes
          .map((code) => ({
            id: code.id,
            ownerEmail: code.ownerEmail,
            note: code.note,
            status: codeStatus(code, now()),
            createdAt: code.createdAt,
            redeemBy: code.redeemBy,
            accessDays: code.accessDays,
            usedAt: code.usedAt,
            usedByBusinessName: businessOf(db, code.usedByBusinessId)?.name ?? null,
          }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      },

      async generateActivationCode(input) {
        const db = await begin()
        const developer = requireDeveloper(db)
        const ownerEmail = input.ownerEmail.trim().toLowerCase()
        const note = cleanText(input.note)
        if (
          !EMAIL_PATTERN.test(ownerEmail) ||
          ownerEmail.length > LIMITS.emailMax ||
          (note?.length ?? 0) > LIMITS.noteMax ||
          !isValidRedeemDays(input.redeemDays) ||
          (input.accessDays !== null && !isValidAccessDays(input.accessDays))
        ) {
          fail('validation')
        }

        let code = newActivationCode()
        let codeHash = await hashActivationCode(code)
        while (db.activationCodes.some((existing) => existing.codeHash === codeHash)) {
          code = newActivationCode()
          codeHash = await hashActivationCode(code)
        }

        const stamp = now()
        const record = {
          id: `code-${crypto.randomUUID()}`,
          codeHash,
          ownerEmail,
          note,
          status: 'unused' as const,
          createdAt: stamp.toISOString(),
          redeemBy: redeemByFromDays(input.redeemDays, stamp),
          accessDays: input.accessDays,
          usedAt: null,
          usedByBusinessId: null,
          revokedAt: null,
          createdBy: developer.id,
        }
        db.activationCodes.push(record)
        store.write(db)
        // The only time the code itself leaves: only its hash is kept.
        return {
          id: record.id,
          code,
          ownerEmail,
          redeemBy: record.redeemBy,
          accessDays: record.accessDays,
        }
      },

      async revokeActivationCode(codeId) {
        const db = await begin()
        requireDeveloper(db)
        const code = db.activationCodes.find((candidate) => candidate.id === codeId)
        if (!code) fail('not_found')
        if (codeStatus(code, now()) !== 'unused') fail('conflict')
        code.status = 'revoked'
        code.revokedAt = now().toISOString()
        store.write(db)
      },
    },

    demo: {
      accounts: DEMO_ACCOUNTS,
      async reset() {
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
        setSignedIn(null)
        await store.reset()
      },
    },
  }

  return api
}
