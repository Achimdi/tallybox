import { beforeEach, describe, expect, it } from 'vitest'
import type { StaffRole } from '@/domain/permissions'
import { AppError, type AppErrorCode } from '@/lib/errors'
import type { Branch, SignInInput, StaffMember, StockTransfer, TallyboxApi } from '../types'
import type { BranchesFixture } from './branches.contract'

/**
 * The contract for stock transfers between branches: pending, in transit,
 * received (or cancelled before it is sent). Stock leaves the sending branch
 * when it is dispatched and reaches the other branch when it is received;
 * whatever did not arrive is written off on the transfer. Both
 * implementations must give the same answers.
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

export function describeTransfersContract(name: string, setup: () => Promise<BranchesFixture>) {
  describe(`TallyboxApi contract: stock transfers (${name})`, () => {
    let fixture: BranchesFixture
    let owner: TallyboxApi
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

      // A second open branch (made once per shop).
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
          name: `Transfers ${tag}`,
          code: `t-${tag}`,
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
      return api
    }

    /** Puts the fixture staff back as the other contracts expect them. */
    async function resetStaff() {
      for (const member of [a, b]) {
        await owner.staff.setRole({ staffId: member.id, staffRole: 'sales' })
        await owner.staff.setBranches({ staffId: member.id, branchIds: [main.id] })
      }
    }

    /** An item with 20 in stock at the main branch and none elsewhere. */
    const stockedItem = (quantity = 20) =>
      owner.items.upsert({
        itemId: crypto.randomUUID(),
        name: `Transfer item ${crypto.randomUUID().slice(0, 8)}`,
        category: '',
        unit: '',
        price: 10000,
        costPrice: null,
        lowStockLevel: 1,
        openingQuantity: quantity,
        tracksOwnStock: true,
        supplies: [],
      })

    const quantityAt = async (itemId: string, branchId: string) =>
      (await owner.items.list(branchId)).find((item) => item.id === itemId)!.quantity

    const send = (
      api: TallyboxApi,
      lines: { itemId?: string; supplyId?: string; quantity: number }[],
      from = main,
      to = other,
    ) =>
      api.transfers.create({
        clientId: crypto.randomUUID(),
        fromBranchId: from.id,
        toBranchId: to.id,
        note: '',
        lines,
      })

    const allReceived = (transfer: StockTransfer) =>
      transfer.lines
        .filter((line) => (line.quantityDispatched ?? 0) > 0)
        .map((line) => ({ lineId: line.id, quantity: line.quantityDispatched ?? 0 }))

    it('moves stock only when sent and when received, and numbers each transfer', async () => {
      const item = await stockedItem()
      const created = await send(owner, [{ itemId: item.id, quantity: 5 }])
      expect(created).toMatchObject({
        status: 'pending',
        fromBranchId: main.id,
        toBranchId: other.id,
        dispatchedAt: null,
      })
      expect(created.number).toBeGreaterThan(0)
      expect(created.lines).toEqual([
        expect.objectContaining({
          itemId: item.id,
          name: item.name,
          quantityRequested: 5,
          quantityDispatched: null,
          quantityReceived: null,
        }),
      ])
      // Nothing moves until it is sent.
      expect(await quantityAt(item.id, main.id)).toBe(20)

      const sent = await owner.transfers.dispatch({ transferId: created.id })
      expect(sent.status).toBe('in_transit')
      expect(sent.lines[0]!.quantityDispatched).toBe(5)
      expect(await quantityAt(item.id, main.id)).toBe(15)
      expect(await quantityAt(item.id, other.id)).toBe(0)
      // Sending twice moves nothing more.
      expect((await owner.transfers.dispatch({ transferId: created.id })).status).toBe('in_transit')
      expect(await quantityAt(item.id, main.id)).toBe(15)

      const received = await owner.transfers.receive({
        transferId: created.id,
        lines: allReceived(sent),
        discrepancyNote: '',
      })
      expect(received.status).toBe('received')
      expect(received.lines[0]!.quantityReceived).toBe(5)
      expect(received.receivedByName).toBeTruthy()
      expect(await quantityAt(item.id, other.id)).toBe(5)
      // Receiving twice adds nothing more.
      await owner.transfers.receive({
        transferId: created.id,
        lines: allReceived(sent),
        discrepancyNote: '',
      })
      expect(await quantityAt(item.id, other.id)).toBe(5)

      // Each branch's ledger says where it went, with the transfer's number.
      const moves = await owner.stock.movements({ itemId: item.id })
      const out = moves.rows.find((move) => move.type === 'transfer_out')!
      const into = moves.rows.find((move) => move.type === 'transfer_in')!
      expect(out).toMatchObject({ branchId: main.id, delta: -5, transferId: created.id })
      expect(into).toMatchObject({ branchId: other.id, delta: 5, transferId: created.id })
      expect(out.transferNumber).toBe(created.number)

      const next = await send(owner, [{ itemId: item.id, quantity: 1 }])
      expect(next.number).toBeGreaterThan(created.number)
      await owner.transfers.cancel(next.id)

      const listed = await owner.transfers.list({ branchId: other.id, status: 'received' })
      expect(listed.rows.some((transfer) => transfer.id === created.id)).toBe(true)
      expect((await owner.transfers.get(created.id)).status).toBe('received')
    })

    it('writes off what did not arrive, with an explanation', async () => {
      const item = await stockedItem()
      const created = await send(owner, [{ itemId: item.id, quantity: 10 }])
      const sent = await owner.transfers.dispatch({ transferId: created.id })
      const lineId = sent.lines[0]!.id
      expect(
        await codeOf(
          owner.transfers.receive({
            transferId: created.id,
            lines: [{ lineId, quantity: 8 }],
            discrepancyNote: '  ',
          }),
        ),
      ).toBe('validation')
      expect(
        await codeOf(
          owner.transfers.receive({
            transferId: created.id,
            lines: [{ lineId, quantity: 11 }],
            discrepancyNote: '',
          }),
        ),
      ).toBe('validation')
      const received = await owner.transfers.receive({
        transferId: created.id,
        lines: [{ lineId, quantity: 8 }],
        discrepancyNote: 'Two bottles broke on the way',
      })
      expect(received.lines[0]).toMatchObject({ quantityDispatched: 10, quantityReceived: 8 })
      expect(received.discrepancyNote).toBe('Two bottles broke on the way')
      // Lost on the way: counted at neither branch.
      expect(await quantityAt(item.id, main.id)).toBe(10)
      expect(await quantityAt(item.id, other.id)).toBe(8)
    })

    it('sends less than asked when short, never more, and never more than there is', async () => {
      const item = await stockedItem(6)
      const created = await send(owner, [{ itemId: item.id, quantity: 9 }])
      const lineId = created.lines[0]!.id
      const error = await errorOf(owner.transfers.dispatch({ transferId: created.id }))
      expect(error.code).toBe('insufficient_stock')
      expect(await quantityAt(item.id, main.id)).toBe(6)
      expect(
        await codeOf(
          owner.transfers.dispatch({ transferId: created.id, lines: [{ lineId, quantity: 10 }] }),
        ),
      ).toBe('validation')
      expect(
        await codeOf(
          owner.transfers.dispatch({ transferId: created.id, lines: [{ lineId, quantity: 0 }] }),
        ),
      ).toBe('validation')
      const sent = await owner.transfers.dispatch({
        transferId: created.id,
        lines: [{ lineId, quantity: 6 }],
      })
      expect(sent.lines[0]).toMatchObject({ quantityRequested: 9, quantityDispatched: 6 })
      expect(await quantityAt(item.id, main.id)).toBe(0)
    })

    it('can be cancelled only before it is sent, and moves forward only', async () => {
      const item = await stockedItem()
      const created = await send(owner, [{ itemId: item.id, quantity: 3 }])
      expect(
        await codeOf(
          owner.transfers.receive({ transferId: created.id, lines: [], discrepancyNote: '' }),
        ),
      ).toBe('transfer_not_dispatched')
      const cancelled = await owner.transfers.cancel(created.id)
      expect(cancelled.status).toBe('cancelled')
      expect(cancelled.cancelledByName).toBeTruthy()
      expect(await codeOf(owner.transfers.dispatch({ transferId: created.id }))).toBe(
        'transfer_cancelled',
      )
      expect(await quantityAt(item.id, main.id)).toBe(20)

      const second = await send(owner, [{ itemId: item.id, quantity: 3 }])
      await owner.transfers.dispatch({ transferId: second.id })
      expect(await codeOf(owner.transfers.cancel(second.id))).toBe('transfer_dispatched')
    })

    it('refuses the same branch twice, closed branches, archived items and bad lines', async () => {
      const item = await stockedItem()
      expect(await codeOf(send(owner, [{ itemId: item.id, quantity: 1 }], main, main))).toBe(
        'validation',
      )
      expect(await codeOf(send(owner, []))).toBe('validation')
      expect(
        await codeOf(
          send(owner, [
            { itemId: item.id, quantity: 1 },
            { itemId: item.id, quantity: 2 },
          ]),
        ),
      ).toBe('validation')
      expect(await codeOf(send(owner, [{ itemId: item.id, quantity: 0 }]))).toBe('validation')
      expect(await codeOf(send(owner, [{ itemId: crypto.randomUUID(), quantity: 1 }]))).toBe(
        'not_found',
      )

      await owner.branches.setActive({ branchId: other.id, active: false })
      try {
        expect(await codeOf(send(owner, [{ itemId: item.id, quantity: 1 }]))).toBe(
          'branch_inactive',
        )
      } finally {
        await owner.branches.setActive({ branchId: other.id, active: true })
      }

      const archived = await stockedItem()
      await owner.items.archive(archived.id)
      expect(await codeOf(send(owner, [{ itemId: archived.id, quantity: 1 }]))).toBe(
        'item_archived',
      )
    })

    it('makes one transfer however often the same form is saved', async () => {
      const item = await stockedItem()
      const input = {
        clientId: crypto.randomUUID(),
        fromBranchId: main.id,
        toBranchId: other.id,
        note: 'Weekend top-up',
        lines: [{ itemId: item.id, quantity: 2 }],
      }
      const first = await owner.transfers.create(input)
      const again = await owner.transfers.create(input)
      expect(again.id).toBe(first.id)
      expect(first.note).toBe('Weekend top-up')
      await owner.transfers.cancel(first.id)
    })

    it('moves shared supplies too', async () => {
      const supply = await owner.supplies.upsert({
        supplyId: crypto.randomUUID(),
        name: `Transfer supply ${crypto.randomUUID().slice(0, 8)}`,
        unit: 'piece',
        costPrice: null,
        lowStockLevel: 1,
        openingQuantity: 12,
      })
      const created = await send(owner, [{ supplyId: supply.id, quantity: 4 }])
      const sent = await owner.transfers.dispatch({ transferId: created.id })
      await owner.transfers.receive({
        transferId: created.id,
        lines: allReceived(sent),
        discrepancyNote: '',
      })
      const at = async (branchId: string) =>
        (await owner.supplies.list(branchId)).find((entry) => entry.id === supply.id)!.quantity
      expect(await at(main.id)).toBe(8)
      expect(await at(other.id)).toBe(4)
    })

    it('keeps an item that is on its way, and its records once it has moved', async () => {
      const item = await stockedItem()
      const created = await send(owner, [{ itemId: item.id, quantity: 2 }])
      const sent = await owner.transfers.dispatch({ transferId: created.id })
      await owner.items.archive(item.id)
      expect(await codeOf(owner.items.delete(item.id))).toBe('in_transfer')
      // Already on its way when it was archived: it still arrives.
      await owner.transfers.receive({
        transferId: created.id,
        lines: allReceived(sent),
        discrepancyNote: '',
      })
      expect((await owner.items.delete(item.id)).outcome).toBe('removed')
      expect((await owner.transfers.get(created.id)).lines[0]!.name).toBe(item.name)
    })

    it('lets each branch do its own part: send from one, receive at the other', async () => {
      const item = await stockedItem()
      try {
        const sender = await as(a, fixture.staffA, 'inventory', [main])
        const receiver = await as(b, fixture.staffB, 'manager', [other])

        // The receiving branch may ask for stock; only the sender may send it.
        const asked = await send(receiver, [{ itemId: item.id, quantity: 4 }])
        expect(await codeOf(receiver.transfers.dispatch({ transferId: asked.id }))).toBe(
          'permission_denied',
        )
        const sent = await sender.transfers.dispatch({ transferId: asked.id })
        expect(
          await codeOf(
            sender.transfers.receive({
              transferId: asked.id,
              lines: allReceived(sent),
              discrepancyNote: '',
            }),
          ),
        ).toBe('permission_denied')
        await receiver.transfers.receive({
          transferId: asked.id,
          lines: allReceived(sent),
          discrepancyNote: '',
        })
        expect(await quantityAt(item.id, other.id)).toBe(4)
        expect((await sender.transfers.list({})).rows.some((t) => t.id === asked.id)).toBe(true)
        // Every branch by name, though the sender works only at the main branch.
        const named = await sender.transfers.branches()
        expect(named[0]).toMatchObject({ id: main.id, isDefault: true })
        expect(named.some((branch) => branch.id === other.id && branch.active)).toBe(true)

        // Sales staff and viewers change nothing; sales staff see no transfers at all.
        const seller = await as(a, fixture.staffA, 'sales', [main])
        expect(await codeOf(send(seller, [{ itemId: item.id, quantity: 1 }]))).toBe(
          'permission_denied',
        )
        expect(await codeOf(seller.transfers.list({}))).toBe('permission_denied')
        expect(await codeOf(seller.transfers.branches())).toBe('permission_denied')
        const viewer = await as(a, fixture.staffA, 'viewer', [main])
        expect((await viewer.transfers.list({})).rows.some((t) => t.id === asked.id)).toBe(true)
        expect(await codeOf(send(viewer, [{ itemId: item.id, quantity: 1 }]))).toBe(
          'permission_denied',
        )
      } finally {
        await resetStaff()
      }
    })
  })
}
