import { beforeEach, describe, expect, it } from 'vitest'
import { dateKey } from '@/lib/dates'
import { AppError, type AppErrorCode } from '@/lib/errors'
import type { StaffRole } from '@/domain/permissions'
import type { Branch, CreateOrderInput, SignInInput, StaffMember, TallyboxApi } from '../types'
import type { BranchesFixture } from './branches.contract'

/**
 * The contract for staff roles: what sales staff, inventory staff, viewers and
 * managers may do, and only at the branches they work at. The database
 * decides; both implementations must give the same answers.
 * Runs against the mock and against Supabase (npm run test:live).
 */

async function errorOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('Expected the call to fail')
}

const codeOf = async (promise: Promise<unknown>): Promise<AppErrorCode> =>
  (await errorOf(promise)).code

const usernameOf = (account: SignInInput) => (account.portal === 'staff' ? account.username : '')

export function describeRolesContract(name: string, setup: () => Promise<BranchesFixture>) {
  describe(`TallyboxApi contract: staff roles (${name})`, () => {
    let fixture: BranchesFixture
    let owner: TallyboxApi
    let timezone: string
    let main: Branch
    let other: Branch
    let a: StaffMember
    let b: StaffMember

    beforeEach(async () => {
      fixture = await setup()
      owner = fixture.api
      const result = await owner.auth.signIn(fixture.owner)
      if (result.kind !== 'user' || !result.user.businessId) {
        throw new Error('fixture owner could not sign in')
      }
      timezone = result.user.timezone ?? 'UTC'

      // A second open branch to work at (made once per shop).
      let branches = await owner.branches.list()
      if (!branches.some((branch) => !branch.isDefault && branch.active)) {
        const desk = fixture.otherBrowser()
        await desk.auth.signIn(fixture.developer)
        const open = branches.filter((branch) => branch.active).length
        await desk.admin.setBranchLimits({
          businessId: result.user.businessId,
          enabled: true,
          maxBranches: open + 1,
        })
        await desk.auth.signOut()
        const tag = crypto.randomUUID().slice(0, 8)
        await owner.branches.create({
          branchId: crypto.randomUUID(),
          name: `Roles ${tag}`,
          code: `r-${tag}`,
          address: '',
          phone: '',
        })
        branches = await owner.branches.list()
      }
      main = branches.find((branch) => branch.isDefault)!
      other = branches.find((branch) => !branch.isDefault && branch.active)!

      const staff = await owner.staff.list()
      a = staff.find((member) => member.username === usernameOf(fixture.staffA))!
      b = staff.find((member) => member.username === usernameOf(fixture.staffB))!
      if (!a || !b) throw new Error('fixture staff not found')
    })

    /** Sets a staff member's role and branches, then signs them in afresh. */
    async function as(
      member: StaffMember,
      account: SignInInput,
      staffRole: StaffRole,
      branches: Branch[],
    ): Promise<TallyboxApi> {
      await owner.staff.setRole({ staffId: member.id, staffRole })
      await owner.staff.setBranches({
        staffId: member.id,
        branchIds: branches.map((branch) => branch.id),
      })
      const api = fixture.otherBrowser()
      const result = await api.auth.signIn(account)
      if (result.kind !== 'user') throw new Error('fixture staff member could not sign in')
      expect(result.user.staffRole).toBe(staffRole)
      return api
    }

    /** An item with stock at both branches. */
    async function stockedItem() {
      const item = await owner.items.upsert({
        itemId: crypto.randomUUID(),
        name: `Role item ${crypto.randomUUID().slice(0, 8)}`,
        category: '',
        unit: '',
        price: 10000,
        costPrice: 6000,
        lowStockLevel: 1,
        openingQuantity: 20,
        tracksOwnStock: true,
        supplies: [],
      })
      await owner.stock.restock({
        clientId: crypto.randomUUID(),
        receivedOn: dateKey(new Date(), timezone),
        supplier: '',
        note: '',
        lines: [{ itemId: item.id, quantity: 20, unitCost: null }],
        branchId: other.id,
      })
      return item
    }

    const order = (itemId: string, branchId: string): CreateOrderInput => ({
      clientOrderId: crypto.randomUUID(),
      lines: [{ itemId, quantity: 1 }],
      paymentMethod: 'cash',
      paymentReference: '',
      paymentConfirmed: true,
      customerName: '',
      customerPhone: '',
      note: '',
      branchId,
    })

    const restock = (api: TallyboxApi, itemId: string, branchId: string) =>
      api.stock.restock({
        clientId: crypto.randomUUID(),
        receivedOn: dateKey(new Date(), timezone),
        supplier: '',
        note: '',
        lines: [{ itemId, quantity: 2, unitCost: null }],
        branchId,
      })

    const today = () => {
      const day = dateKey(new Date(), timezone)
      return { from: day, to: day }
    }

    it('lets only the owner set roles and branches', async () => {
      const staff = await as(a, fixture.staffA, 'sales', [main])
      expect(await codeOf(staff.staff.setRole({ staffId: a.id, staffRole: 'manager' }))).toBe(
        'permission_denied',
      )
      expect(
        await codeOf(staff.staff.setBranches({ staffId: a.id, branchIds: [main.id, other.id] })),
      ).toBe('permission_denied')
      expect(await codeOf(owner.staff.setBranches({ staffId: a.id, branchIds: [] }))).toBe(
        'validation',
      )
      const updated = await owner.staff.setBranches({
        staffId: a.id,
        branchIds: [main.id, other.id],
      })
      expect([...updated.branchIds].sort()).toEqual([main.id, other.id].sort())
      expect(updated.staffRole).toBe('sales')
    })

    it('lets sales staff sell only where they work, and see nothing else', async () => {
      const item = await stockedItem()
      const staff = await as(a, fixture.staffA, 'sales', [other])
      expect(await codeOf(staff.orders.create(order(item.id, main.id)))).toBe('permission_denied')
      const sold = await staff.orders.create(order(item.id, other.id))
      expect(sold.branchId).toBe(other.id)
      expect((await staff.branches.list()).map((branch) => branch.id)).toEqual([other.id])
      expect(await codeOf(staff.reports.dashboard(other.id))).toBe('permission_denied')
      expect(await codeOf(staff.orders.list(today()))).toBe('permission_denied')
      expect(await codeOf(staff.stock.movements({}))).toBe('permission_denied')
      expect(await codeOf(staff.staff.list())).toBe('permission_denied')
    })

    it('lets inventory staff record deliveries and counts, but not sell', async () => {
      const item = await stockedItem()
      const staff = await as(a, fixture.staffA, 'inventory', [main])
      await restock(staff, item.id, main.id)
      const counted = await staff.stock.adjust({
        itemId: item.id,
        countedQuantity: 21,
        expectedQuantity: 22,
        reason: 'damaged',
        note: '',
        branchId: main.id,
      })
      expect(counted.quantity).toBe(21)
      expect(await codeOf(restock(staff, item.id, other.id))).toBe('permission_denied')
      expect(await codeOf(staff.orders.create(order(item.id, main.id)))).toBe('permission_denied')
      const moves = await staff.stock.movements({ itemId: item.id })
      expect(moves.rows.every((move) => move.branchId === main.id)).toBe(true)
      expect(moves.total).toBeGreaterThan(0)
      expect(await codeOf(staff.orders.list(today()))).toBe('permission_denied')
    })

    it('lets viewers see their branch, and change nothing', async () => {
      const item = await stockedItem()
      const staff = await as(a, fixture.staffA, 'viewer', [main])
      expect((await staff.reports.dashboard(main.id)).today).toBeDefined()
      expect(await codeOf(staff.reports.dashboard())).toBe('permission_denied')
      expect(await codeOf(staff.reports.dashboard(other.id))).toBe('not_found')
      const report = await staff.reports.summary(today(), main.id)
      expect(report.stockValue).toBeNull()
      expect(await codeOf(restock(staff, item.id, main.id))).toBe('permission_denied')
      expect(await codeOf(staff.orders.create(order(item.id, main.id)))).toBe('permission_denied')
    })

    it('lets managers run their branches: sales, voids and their staff', async () => {
      const item = await stockedItem()
      const seller = await as(b, fixture.staffB, 'sales', [other])
      const manager = await as(a, fixture.staffA, 'manager', [other])

      const sold = await seller.orders.create(order(item.id, other.id))
      const listed = await manager.orders.list({ ...today(), branchId: other.id })
      expect(listed.rows.some((entry) => entry.id === sold.id)).toBe(true)
      const voided = await manager.orders.void({ orderId: sold.id, reason: 'Rang up twice' })
      expect(voided.status).toBe('voided')
      expect(await codeOf(manager.reports.dashboard(main.id))).toBe('not_found')

      const team = await manager.staff.list()
      expect(team.some((member) => member.id === b.id)).toBe(true)
      expect(team.every((member) => member.branchIds.every((id) => id === other.id))).toBe(true)
      expect((await manager.staff.setActive({ staffId: b.id, active: false })).active).toBe(false)
      expect((await manager.staff.setActive({ staffId: b.id, active: true })).active).toBe(true)
      expect(await codeOf(manager.staff.setRole({ staffId: b.id, staffRole: 'viewer' }))).toBe(
        'permission_denied',
      )

      // Someone who also works at a branch the manager doesn't is not theirs to manage.
      await owner.staff.setBranches({ staffId: b.id, branchIds: [main.id, other.id] })
      expect(await codeOf(manager.staff.setActive({ staffId: b.id, active: false }))).toBe(
        'permission_denied',
      )

      // Back to how the other contracts expect them.
      await owner.staff.setRole({ staffId: a.id, staffRole: 'sales' })
      await owner.staff.setBranches({ staffId: a.id, branchIds: [main.id] })
      await owner.staff.setBranches({ staffId: b.id, branchIds: [main.id] })
    })
  })
}
