import { beforeEach, describe, expect, it } from 'vitest'
import { dateKey } from '@/lib/dates'
import { AppError, type AppErrorCode } from '@/lib/errors'
import type {
  Branch,
  BranchInput,
  CreateOrderInput,
  ItemInput,
  SignInInput,
  TallyboxApi,
} from '../types'
import type { ShopFixture } from './orders.contract'

/**
 * The contract for branches: one business, several locations, each with its
 * own stock, sales and holds. Tallybox switches more branches on per business
 * and sets how many may be open. Anything without a branch belongs to the main
 * branch, so a single-branch shop works exactly as before.
 * Runs against the mock and against Supabase (npm run test:live).
 *
 * The tests share one shop on Supabase, so each makes its own branches and
 * items, and leaves the main branch where it found it.
 */

export interface BranchesFixture extends ShopFixture {
  developer: SignInInput
}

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

export function describeBranchesContract(name: string, setup: () => Promise<BranchesFixture>) {
  describe(`TallyboxApi contract: branches (${name})`, () => {
    let fixture: BranchesFixture
    let owner: TallyboxApi
    let staff: TallyboxApi
    let businessId: string
    let timezone: string

    beforeEach(async () => {
      fixture = await setup()
      owner = fixture.api
      const result = await owner.auth.signIn(fixture.owner)
      if (result.kind !== 'user' || !result.user.businessId) {
        throw new Error('fixture owner could not sign in')
      }
      businessId = result.user.businessId
      timezone = result.user.timezone ?? 'UTC'
      staff = fixture.otherBrowser()
      await staff.auth.signIn(fixture.staffA)
    })

    const tag = () => crypto.randomUUID().slice(0, 8)

    const newBranch = (overrides: Partial<BranchInput> = {}): BranchInput => {
      const id = tag()
      return {
        branchId: crypto.randomUUID(),
        name: `Branch ${id}`,
        code: `b-${id}`,
        address: '',
        phone: '',
        ...overrides,
      }
    }

    const newItem = (overrides: Partial<ItemInput> = {}): ItemInput => ({
      itemId: crypto.randomUUID(),
      name: `Branch item ${tag()}`,
      category: '',
      unit: '',
      price: 10000,
      costPrice: null,
      lowStockLevel: 2,
      openingQuantity: 0,
      tracksOwnStock: true,
      supplies: [],
      ...overrides,
    })

    const order = (
      lines: CreateOrderInput['lines'],
      extra: Partial<CreateOrderInput> = {},
    ): CreateOrderInput => ({
      clientOrderId: crypto.randomUUID(),
      lines,
      paymentMethod: 'cash',
      paymentReference: '',
      paymentConfirmed: true,
      customerName: '',
      customerPhone: '',
      note: '',
      ...extra,
    })

    const mainOf = (branches: readonly Branch[]) => branches.find((branch) => branch.isDefault)!

    /** The developer switches branches on with room for `extra` more open ones (or off). */
    async function setLimits(extra: number, enabled = true) {
      const open = (await owner.branches.list()).filter((branch) => branch.active).length
      const desk = fixture.otherBrowser()
      await desk.auth.signIn(fixture.developer)
      await desk.admin.setBranchLimits({ businessId, enabled, maxBranches: open + extra })
      await desk.auth.signOut()
    }

    /** A new open branch. */
    /** A new open branch, where staff member A also works (as sales staff). */
    async function addBranch(overrides: Partial<BranchInput> = {}) {
      await setLimits(1)
      const branch = await owner.branches.create(newBranch(overrides))
      const staffA = (await owner.staff.list()).find(
        (member) =>
          fixture.staffA.portal === 'staff' && member.username === fixture.staffA.username,
      )
      if (!staffA) throw new Error('fixture staff member A not found')
      await owner.staff.setRole({ staffId: staffA.id, staffRole: 'sales' })
      await owner.staff.setBranches({
        staffId: staffA.id,
        branchIds: [...new Set([...staffA.branchIds, branch.id])],
      })
      return branch
    }

    const quantityAt = async (api: TallyboxApi, itemId: string, branchId?: string | null) =>
      (await api.items.list(branchId)).find((item) => item.id === itemId)!.quantity

    it('gives every business one main branch, always open', async () => {
      const branches = await owner.branches.list()
      expect(branches.filter((branch) => branch.isDefault)).toHaveLength(1)
      expect(branches[0]).toMatchObject({ isDefault: true, active: true })
      expect(
        await codeOf(owner.branches.setActive({ branchId: branches[0]!.id, active: false })),
      ).toBe('branch_is_default')
    })

    it('lets only the developer switch branches on, and holds the limit', async () => {
      expect(
        await codeOf(owner.admin.setBranchLimits({ businessId, enabled: true, maxBranches: 5 })),
      ).toBe('not_found')

      await setLimits(0, false)
      expect(await codeOf(owner.branches.create(newBranch()))).toBe('branches_not_enabled')
      expect((await owner.business.get()).branchesEnabled).toBe(false)

      await setLimits(1)
      const settings = await owner.business.get()
      expect(settings.branchesEnabled).toBe(true)
      const input = newBranch({ name: `  Lekki ${tag()} `, code: ` LEKKI-${tag()} ` })
      const branch = await owner.branches.create(input)
      expect(branch).toMatchObject({
        id: input.branchId,
        name: input.name.trim(),
        code: input.code.trim().toLowerCase(),
        isDefault: false,
        active: true,
      })
      // Saving the same branch again adds nothing.
      expect((await owner.branches.create(input)).id).toBe(input.branchId)
      const listed = await owner.branches.list()
      expect(listed.filter((entry) => entry.id === input.branchId)).toHaveLength(1)
      expect(listed.filter((entry) => entry.active)).toHaveLength(settings.maxBranches)
      expect(await codeOf(owner.branches.create(newBranch()))).toBe('branch_limit')

      const desk = fixture.otherBrowser()
      await desk.auth.signIn(fixture.developer)
      const detail = await desk.admin.getBusiness(businessId)
      expect(detail).toMatchObject({
        branchesEnabled: true,
        maxBranches: settings.maxBranches,
        openBranchCount: settings.maxBranches,
      })
      await desk.auth.signOut()
    })

    it('refuses bad, clashing or unauthorised branches', async () => {
      const first = await addBranch()
      await setLimits(1)
      expect(await codeOf(owner.branches.create(newBranch({ code: 'Not a code!' })))).toBe(
        'validation',
      )
      expect(await codeOf(owner.branches.create(newBranch({ name: '   ' })))).toBe('validation')
      expect(
        await codeOf(owner.branches.create(newBranch({ name: first.name.toUpperCase() }))),
      ).toBe('branch_name_taken')
      expect(await codeOf(owner.branches.create(newBranch({ code: first.code })))).toBe(
        'branch_code_taken',
      )
      expect(await codeOf(staff.branches.create(newBranch()))).toBe('permission_denied')

      const renamed = await owner.branches.update({
        branchId: first.id,
        name: `${first.name} East`,
        code: first.code,
        address: '1 Admiralty Way',
        phone: '0801 000 0009',
      })
      expect(renamed).toMatchObject({ name: `${first.name} East`, address: '1 Admiralty Way' })
    })

    it('keeps stock, sales and voids per branch', async () => {
      const branch = await addBranch()
      const item = await owner.items.upsert(newItem({ openingQuantity: 5 }))
      expect(item.quantity).toBe(5)
      expect(await quantityAt(owner, item.id, branch.id)).toBe(0)

      await owner.stock.restock({
        clientId: crypto.randomUUID(),
        receivedOn: dateKey(new Date(), timezone),
        supplier: '',
        note: '',
        lines: [{ itemId: item.id, quantity: 3, unitCost: null }],
        branchId: branch.id,
      })
      expect(await quantityAt(owner, item.id, branch.id)).toBe(3)
      expect(await quantityAt(owner, item.id)).toBe(5)

      // The branch can't sell more than it has, whatever the main branch has.
      expect(
        await codeOf(
          staff.orders.create(order([{ itemId: item.id, quantity: 4 }], { branchId: branch.id })),
        ),
      ).toBe('insufficient_stock')
      const sale = await staff.orders.create(
        order([{ itemId: item.id, quantity: 2 }], { branchId: branch.id }),
      )
      expect(sale.branchId).toBe(branch.id)
      expect(await quantityAt(staff, item.id, branch.id)).toBe(1)
      expect(await quantityAt(staff, item.id)).toBe(5)

      // No branch: the main branch.
      const mainSale = await staff.orders.create(order([{ itemId: item.id, quantity: 1 }]))
      expect(mainSale.branchId).toBe(mainOf(await owner.branches.list()).id)
      expect(await quantityAt(owner, item.id)).toBe(4)

      // A void gives the stock back where it was taken.
      await owner.orders.void({ orderId: sale.id, reason: 'Rang up twice' })
      expect(await quantityAt(owner, item.id, branch.id)).toBe(3)
      expect(await quantityAt(owner, item.id)).toBe(4)

      const moves = await owner.stock.movements({ itemId: item.id, branchId: branch.id })
      expect(moves.rows.map((move) => `${move.type} ${move.delta}`).sort()).toEqual([
        'restock 3',
        'sale -2',
        'void 2',
      ])
      expect(moves.rows.every((move) => move.branchId === branch.id)).toBe(true)

      // A count at the branch starts from the branch's own stock.
      const stale = await errorOf(
        owner.stock.adjust({
          itemId: item.id,
          countedQuantity: 1,
          expectedQuantity: 4,
          reason: 'damaged',
          note: '',
          branchId: branch.id,
        }),
      )
      expect(stale.code).toBe('conflict')
      expect(stale.details?.quantity).toBe(3)
      const counted = await owner.stock.adjust({
        itemId: item.id,
        countedQuantity: 1,
        expectedQuantity: 3,
        reason: 'damaged',
        note: '',
        branchId: branch.id,
      })
      expect(counted.quantity).toBe(1)
      expect(await quantityAt(owner, item.id)).toBe(4)
    })

    it('puts a new item’s opening count and holds at the branch chosen', async () => {
      const branch = await addBranch()
      const item = await owner.items.upsert(
        newItem({ openingQuantity: 7, openingBranchId: branch.id }),
      )
      expect(item.quantity).toBe(7)
      expect(await quantityAt(owner, item.id, branch.id)).toBe(7)
      expect(await quantityAt(owner, item.id)).toBe(0)

      const held = await staff.held.save({
        lines: [{ itemId: item.id, quantity: 2 }],
        customerName: '',
        customerPhone: '',
        note: '',
        branchId: branch.id,
      })
      expect(held.branchId).toBe(branch.id)
      expect(held.lines[0]?.available).toBe(7)
      // Editing a hold keeps its branch.
      const edited = await staff.held.save({
        heldOrderId: held.id,
        lines: [{ itemId: item.id, quantity: 3 }],
        customerName: 'Chi',
        customerPhone: '',
        note: '',
      })
      expect(edited.branchId).toBe(branch.id)
      await staff.held.discard(held.id)
    })

    it('closes a branch without losing its records, and sells nothing more there', async () => {
      const branch = await addBranch()
      const item = await owner.items.upsert(
        newItem({ openingQuantity: 4, openingBranchId: branch.id }),
      )
      const sold = await staff.orders.create(
        order([{ itemId: item.id, quantity: 1 }], { branchId: branch.id }),
      )

      const closed = await owner.branches.setActive({ branchId: branch.id, active: false })
      expect(closed.active).toBe(false)
      expect((await owner.branches.list()).some((entry) => entry.id === branch.id)).toBe(true)
      expect((await staff.branches.list()).some((entry) => entry.id === branch.id)).toBe(false)
      expect(
        await codeOf(
          staff.orders.create(order([{ itemId: item.id, quantity: 1 }], { branchId: branch.id })),
        ),
      ).toBe('branch_inactive')
      expect(await codeOf(owner.branches.setDefault(branch.id))).toBe('branch_inactive')
      expect((await owner.orders.get(sold.id)).branchId).toBe(branch.id)

      // A sale made offline there before it closed is still recorded there.
      // (The server's own time of the sale above: after staff member A started there, before it closed.)
      const offline = await staff.orders.createOffline({
        clientOrderId: crypto.randomUUID(),
        offlineRef: 'OFF-K7QM-0042',
        soldAt: sold.createdAt,
        lines: [{ itemId: item.id, quantity: 1, unitPrice: item.price, name: item.name }],
        paymentMethod: 'cash',
        paymentReference: '',
        customerName: '',
        customerPhone: '',
        note: '',
        branchId: branch.id,
      })
      expect(offline.branchId).toBe(branch.id)
      expect(await quantityAt(owner, item.id, branch.id)).toBe(2)

      // Opening it again needs a free slot.
      await setLimits(0)
      expect(await codeOf(owner.branches.setActive({ branchId: branch.id, active: true }))).toBe(
        'branch_limit',
      )
      await setLimits(1)
      expect((await owner.branches.setActive({ branchId: branch.id, active: true })).active).toBe(
        true,
      )
    })

    it('reports one branch, or every branch together', async () => {
      const branch = await addBranch()
      const item = await owner.items.upsert(
        newItem({ price: 25000, openingQuantity: 10, openingBranchId: branch.id }),
      )
      const before = await owner.reports.dashboard(branch.id)
      const all = await owner.reports.dashboard()
      await staff.orders.create(order([{ itemId: item.id, quantity: 2 }], { branchId: branch.id }))

      const after = await owner.reports.dashboard(branch.id)
      expect(after.today.sales - before.today.sales).toBe(50000)
      expect((await owner.reports.dashboard()).today.sales - all.today.sales).toBe(50000)

      const today = dateKey(new Date(), timezone)
      const range = { from: today, to: today }
      const report = await owner.reports.summary(range, branch.id)
      expect(report.sales).toBe(50000)
      expect(report.byBranch).toEqual([{ branchId: branch.id, sales: 50000, orders: 1 }])
      const everything = await owner.reports.summary(range)
      expect(everything.byBranch.some((entry) => entry.branchId === branch.id)).toBe(true)

      const listed = await owner.orders.list({ from: today, to: today, branchId: branch.id })
      expect(listed.rows.every((entry) => entry.branchId === branch.id)).toBe(true)
      expect(listed.total).toBe(1)
      const exported = await owner.reports.exportOrders(range, branch.id)
      expect(exported.orders.map((entry) => entry.branchId)).toEqual([branch.id])

      const otherShop = await codeOf(owner.reports.dashboard(crypto.randomUUID()))
      expect(otherShop).toBe('not_found')
    })

    it('moves the main branch, and anything without a branch follows it', async () => {
      const branch = await addBranch()
      const item = await owner.items.upsert(
        newItem({ openingQuantity: 6, openingBranchId: branch.id }),
      )
      const main = mainOf(await owner.branches.list())
      try {
        await owner.branches.setDefault(branch.id)
        const branches = await owner.branches.list()
        expect(mainOf(branches).id).toBe(branch.id)
        expect(branches[0]?.id).toBe(branch.id)
        expect(await quantityAt(owner, item.id)).toBe(6)
        expect(await codeOf(owner.branches.setActive({ branchId: branch.id, active: false }))).toBe(
          'branch_is_default',
        )
      } finally {
        await owner.branches.setDefault(main.id)
      }
      expect(mainOf(await owner.branches.list()).id).toBe(main.id)
      expect(await quantityAt(owner, item.id)).toBe(0)
    })
  })
}
