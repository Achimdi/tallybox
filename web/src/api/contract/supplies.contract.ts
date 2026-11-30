import { beforeEach, describe, expect, it } from 'vitest'
import { dateKey } from '@/lib/dates'
import { AppError, type AppErrorCode } from '@/lib/errors'
import type { ItemInput, SupplyInput, TallyboxApi } from '../types'
import { hasFeatures, type ShopFeature, type ShopFixture } from './orders.contract'

/**
 * The contract for shared supplies: stock counted by packaging or materials,
 * like 300 ml bottles used by several drinks. An item can count its own stock,
 * use shared supplies, both, or neither.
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

/**
 * `features` lists the parts the implementation has so far; left out, it has
 * everything (the demo). Tests needing a part not built yet are skipped.
 */
export function describeSuppliesContract(
  name: string,
  setup: () => Promise<ShopFixture>,
  features?: readonly ShopFeature[],
) {
  const has = (...needed: readonly ShopFeature[]) => hasFeatures(features, needed)
  describe(`TallyboxApi contract: shared supplies (${name})`, () => {
    let fixture: ShopFixture
    let owner: TallyboxApi
    let staff: TallyboxApi
    let today: string

    beforeEach(async () => {
      fixture = await setup()
      owner = fixture.api
      const result = await owner.auth.signIn(fixture.owner)
      if (result.kind !== 'user') throw new Error('fixture owner could not sign in')
      staff = fixture.otherBrowser()
      await staff.auth.signIn(fixture.staffA)
      // The business's own day, from its time zone (works before the dashboard exists).
      const session = await owner.auth.getSession()
      today = dateKey(
        new Date(),
        session?.kind === 'user' ? (session.user.timezone ?? 'UTC') : 'UTC',
      )
    })

    const tag = () => crypto.randomUUID().slice(0, 8)

    const newSupply = (overrides: Partial<SupplyInput> = {}): SupplyInput => ({
      supplyId: crypto.randomUUID(),
      name: `Bottle ${tag()}`,
      unit: 'bottle',
      costPrice: 6000,
      lowStockLevel: 100,
      openingQuantity: 1000,
      ...overrides,
    })

    const newItem = (overrides: Partial<ItemInput> = {}): ItemInput => ({
      itemId: crypto.randomUUID(),
      name: `Drink ${tag()}`,
      category: 'Drinks',
      unit: '',
      price: 50000,
      costPrice: null,
      lowStockLevel: 5,
      openingQuantity: 0,
      tracksOwnStock: false,
      supplies: [],
      ...overrides,
    })

    const sell = (api: TallyboxApi, lines: { itemId: string; quantity: number }[]) =>
      api.orders.create({
        clientOrderId: crypto.randomUUID(),
        lines,
        paymentMethod: 'cash',
        paymentReference: '',
        paymentConfirmed: true,
        customerName: '',
        customerPhone: '',
        note: '',
      })

    const supplyNow = async (supplyId: string, api = owner) =>
      (await api.supplies.list()).find((supply) => supply.id === supplyId)
    const itemNow = async (itemId: string, api = owner) =>
      (await api.items.list()).find((item) => item.id === itemId)

    /** A supply's quantity must always equal the sum of its ledger, and never go below zero. */
    async function expectSupplyLedgerMatches(supplyId: string) {
      const { rows, total } = await owner.stock.movements({ supplyId, limit: 200 })
      expect(total).toBe(rows.length)
      const quantity = (await supplyNow(supplyId))?.quantity
      expect(rows.reduce((sum, move) => sum + move.delta, 0)).toBe(quantity)
      expect(rows.every((move) => move.quantityAfter >= 0)).toBe(true)
    }

    /** A drinks business: three drinks sharing bottles; apple juice also counts its own 800. */
    async function drinksShop() {
      const bottle = await owner.supplies.upsert(newSupply())
      const use = [{ supplyId: bottle.id, unitsPerSale: 1 }]
      const coke = await owner.items.upsert(newItem({ supplies: use }))
      const fanta = await owner.items.upsert(newItem({ supplies: use }))
      const apple = await owner.items.upsert(
        newItem({ supplies: use, tracksOwnStock: true, openingQuantity: 800 }),
      )
      return { bottle, coke, fanta, apple }
    }

    // --- Supplies themselves -------------------------------------------------

    it('creates a supply with an opening count in the ledger, and a cost only the owner sees', async () => {
      const input = newSupply({ name: '  300 ml   bottle x ' })
      const supply = await owner.supplies.upsert(input)
      expect(supply).toMatchObject({
        id: input.supplyId,
        name: '300 ml bottle x',
        unit: 'bottle',
        quantity: 1000,
        lowStockLevel: 100,
        active: true,
        usedBy: [],
      })
      expect((await owner.supplies.costs())[supply.id]).toBe(6000)
      const { rows } = await owner.stock.movements({ supplyId: supply.id })
      expect(rows).toEqual([
        expect.objectContaining({
          type: 'opening',
          delta: 1000,
          quantityBefore: 0,
          quantityAfter: 1000,
          supplyId: supply.id,
          itemId: null,
        }),
      ])

      // Staff see the supply (to know what can be sold) but never its cost.
      expect((await supplyNow(supply.id, staff))?.quantity).toBe(1000)
      expect(Object.keys((await supplyNow(supply.id, staff)) ?? {})).not.toContain('costPrice')
      expect(await codeOf(staff.supplies.costs())).toBe('permission_denied')
    })

    it('saves the same new supply only once, refuses duplicate names, and keeps staff out', async () => {
      const input = newSupply()
      await owner.supplies.upsert(input)
      const again = await owner.supplies.upsert({ ...input, name: `${input.name} v2` })
      expect(again.quantity).toBe(1000)
      expect((await owner.stock.movements({ supplyId: input.supplyId })).total).toBe(1)

      expect(
        await codeOf(owner.supplies.upsert(newSupply({ name: again.name.toUpperCase() }))),
      ).toBe('supply_name_taken')
      expect(await codeOf(owner.supplies.upsert(newSupply({ name: ' ' })))).toBe('validation')
      expect(await codeOf(owner.supplies.upsert(newSupply({ openingQuantity: -1 })))).toBe(
        'validation',
      )
      expect(await codeOf(staff.supplies.upsert(newSupply()))).toBe('permission_denied')
      expect(await codeOf(staff.supplies.archive(input.supplyId))).toBe('permission_denied')
    })

    // --- Selling ---------------------------------------------------------------

    it('deducts nothing when items and supplies are created or given opening counts', async () => {
      const { bottle, apple } = await drinksShop()
      expect((await supplyNow(bottle.id))?.quantity).toBe(1000)
      expect((await itemNow(apple.id))?.quantity).toBe(800)
      expect((await owner.stock.movements({ supplyId: bottle.id })).total).toBe(1)
    })

    it.skipIf(!has('orders'))(
      'adds up every line: 10 Coke + 10 apple juice + 10 Fanta use 30 bottles',
      async () => {
        const { bottle, coke, fanta, apple } = await drinksShop()
        const order = await sell(staff, [
          { itemId: coke.id, quantity: 10 },
          { itemId: apple.id, quantity: 10 },
          { itemId: fanta.id, quantity: 10 },
        ])

        expect((await supplyNow(bottle.id))?.quantity).toBe(970)
        // "Both": apple juice's own stock goes down too.
        expect((await itemNow(apple.id))?.quantity).toBe(790)

        // Each deduction is its own ledger entry, linked to the order and to its item.
        const { rows } = await owner.stock.movements({ supplyId: bottle.id, type: 'sale' })
        expect(rows).toHaveLength(3)
        expect(rows.every((move) => move.orderId === order.id && move.delta === -10)).toBe(true)
        expect(rows.map((move) => move.sourceItemId).sort()).toEqual(
          [coke.id, fanta.id, apple.id].sort(),
        )
        // Items that don't count their own stock have no ledger entries of their own.
        expect((await owner.stock.movements({ itemId: coke.id })).total).toBe(0)
        await expectSupplyLedgerMatches(bottle.id)
      },
    )

    it('limits sales only by own stock, and shows what the supplies cover as a warning', async () => {
      const bottle = await owner.supplies.upsert(newSupply({ openingQuantity: 25 }))
      const cap = await owner.supplies.upsert(newSupply({ openingQuantity: 7 }))
      const single = await owner.items.upsert(
        newItem({ supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }] }),
      )
      const crate = await owner.items.upsert(
        newItem({ supplies: [{ supplyId: bottle.id, unitsPerSale: 12 }] }),
      )
      const capped = await owner.items.upsert(
        newItem({
          supplies: [
            { supplyId: bottle.id, unitsPerSale: 1 },
            { supplyId: cap.id, unitsPerSale: 1 },
          ],
        }),
      )
      const both = await owner.items.upsert(
        newItem({
          tracksOwnStock: true,
          openingQuantity: 3,
          supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }],
        }),
      )
      const neither = await owner.items.upsert(newItem())

      // Supplies never limit a sale: only own stock does.
      expect([single, crate, capped, both, neither].map((item) => item.available)).toEqual([
        null,
        null,
        null,
        3,
        null,
      ])
      // What the supplies cover: the lowest of each supply ÷ units per sale.
      expect([single, crate, capped, both, neither].map((item) => item.suppliesCover)).toEqual([
        25,
        2,
        7,
        25,
        null,
      ])
      // Staff see the same numbers, and which supplies an item uses.
      const seen = await itemNow(capped.id, staff)
      expect(seen).toMatchObject({ available: null, suppliesCover: 7 })
      expect(seen?.supplies.map((use) => use.supplyId).sort()).toEqual([bottle.id, cap.id].sort())
    })

    it.skipIf(!has('orders'))(
      'keeps selling when a supply runs out: it gives what is counted and stops at 0',
      async () => {
        const bottle = await owner.supplies.upsert(newSupply({ openingQuantity: 15 }))
        const use = [{ supplyId: bottle.id, unitsPerSale: 1 }]
        const coke = await owner.items.upsert(newItem({ supplies: use }))
        const fanta = await owner.items.upsert(newItem({ supplies: use }))

        // Together they use 20 bottles and only 15 are counted: it still sells.
        const first = await sell(staff, [
          { itemId: coke.id, quantity: 10 },
          { itemId: fanta.id, quantity: 10 },
        ])
        expect(first.total).toBe(20 * 50000)
        expect((await supplyNow(bottle.id))?.quantity).toBe(0)
        // Coke took 10, Fanta the last 5: never below zero.
        const { rows } = await owner.stock.movements({ supplyId: bottle.id, type: 'sale' })
        expect(rows.map((move) => [move.sourceItemId, move.delta]).sort()).toEqual(
          [
            [coke.id, -10],
            [fanta.id, -5],
          ].sort(),
        )

        // With none counted, sales go on and leave the count (and the ledger) alone.
        const second = await sell(staff, [{ itemId: coke.id, quantity: 3 }])
        expect((await supplyNow(bottle.id))?.quantity).toBe(0)
        expect((await owner.stock.movements({ supplyId: bottle.id, type: 'sale' })).total).toBe(2)

        // A restock owes nothing: 100 arrive, 100 are counted.
        await owner.stock.restock({
          clientId: crypto.randomUUID(),
          receivedOn: today,
          supplier: '',
          note: '',
          lines: [{ supplyId: bottle.id, quantity: 100, unitCost: null }],
        })
        expect((await supplyNow(bottle.id))?.quantity).toBe(100)

        // A void gives back only what that order really took.
        await owner.orders.void({ orderId: first.id, reason: 'Contract' })
        expect((await supplyNow(bottle.id))?.quantity).toBe(115)
        await owner.orders.void({ orderId: second.id, reason: 'Contract' })
        expect((await supplyNow(bottle.id))?.quantity).toBe(115)
        await expectSupplyLedgerMatches(bottle.id)
      },
    )

    it.skipIf(!has('orders'))(
      "refuses only when an item's own stock is short, whatever its supplies",
      async () => {
        const bottle = await owner.supplies.upsert(newSupply({ openingQuantity: 0 }))
        const juice = await owner.items.upsert(
          newItem({
            tracksOwnStock: true,
            openingQuantity: 3,
            supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }],
          }),
        )
        const error = await errorOf(sell(staff, [{ itemId: juice.id, quantity: 4 }]))
        expect(error.code).toBe('insufficient_stock')
        expect(error.details?.problems).toEqual([
          expect.objectContaining({ itemId: juice.id, available: 3, requested: 4 }),
        ])
        // Its own 3 still sell, though no bottles are counted.
        await sell(staff, [{ itemId: juice.id, quantity: 3 }])
        expect((await itemNow(juice.id))?.available).toBe(0)
        expect((await supplyNow(bottle.id))?.quantity).toBe(0)
      },
    )

    it.skipIf(!has('orders'))(
      'sells items that count nothing without any stock check or ledger entry',
      async () => {
        const rice = await owner.items.upsert(newItem())
        await sell(staff, [{ itemId: rice.id, quantity: 500 }])
        expect((await itemNow(rice.id))?.available).toBeNull()
        expect((await owner.stock.movements({ itemId: rice.id })).total).toBe(0)
      },
    )

    // --- Voids -----------------------------------------------------------------

    it.skipIf(!has('orders'))(
      "voiding puts back both the item's own stock and the supplies it used",
      async () => {
        const { bottle, coke, apple } = await drinksShop()
        const order = await sell(staff, [
          { itemId: apple.id, quantity: 10 },
          { itemId: coke.id, quantity: 5 },
        ])
        expect((await supplyNow(bottle.id))?.quantity).toBe(985)

        await owner.orders.void({ orderId: order.id, reason: 'Contract' })
        expect((await supplyNow(bottle.id))?.quantity).toBe(1000)
        expect((await itemNow(apple.id))?.quantity).toBe(800)
        const { rows } = await owner.stock.movements({ supplyId: bottle.id, type: 'void' })
        expect(rows.map((move) => move.delta).sort()).toEqual([10, 5].sort())
        expect(rows.every((move) => move.orderId === order.id)).toBe(true)
        await expectSupplyLedgerMatches(bottle.id)
      },
    )

    it.skipIf(!has('orders'))(
      "a void reverses the order's own entries, even after the item's usage changed",
      async () => {
        const bottle = await owner.supplies.upsert(newSupply())
        const cap = await owner.supplies.upsert(newSupply())
        const input = newItem({ supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }] })
        const drink = await owner.items.upsert(input)
        const order = await sell(staff, [{ itemId: drink.id, quantity: 10 }])

        // Later the owner changes what the drink uses: two bottles and a cap.
        await owner.items.upsert({
          ...input,
          supplies: [
            { supplyId: bottle.id, unitsPerSale: 2 },
            { supplyId: cap.id, unitsPerSale: 1 },
          ],
        })
        await owner.orders.void({ orderId: order.id, reason: 'Contract' })

        // Exactly the 10 bottles that order took come back; caps were never used.
        expect((await supplyNow(bottle.id))?.quantity).toBe(1000)
        expect((await supplyNow(cap.id))?.quantity).toBe(1000)
        // New sales use the new amounts.
        await sell(staff, [{ itemId: drink.id, quantity: 3 }])
        expect((await supplyNow(bottle.id))?.quantity).toBe(994)
        expect((await supplyNow(cap.id))?.quantity).toBe(997)
        await expectSupplyLedgerMatches(bottle.id)
        await expectSupplyLedgerMatches(cap.id)
      },
    )

    // --- Changing how an item counts stock ---------------------------------------

    it('records every change to how an item counts stock, and only the owner can make one', async () => {
      const bottle = await owner.supplies.upsert(newSupply())
      const input = newItem({ tracksOwnStock: true, openingQuantity: 12 })
      const item = await owner.items.upsert(input)
      expect(await owner.items.stockModeChanges(item.id)).toEqual([])

      // Saving without changing the mode records nothing.
      await owner.items.upsert({ ...input, price: 60000 })
      expect(await owner.items.stockModeChanges(item.id)).toEqual([])

      const changed = await owner.items.upsert({
        ...input,
        tracksOwnStock: false,
        supplies: [{ supplyId: bottle.id, unitsPerSale: 2 }],
      })
      expect(changed).toMatchObject({ tracksOwnStock: false, available: null, suppliesCover: 500 })
      expect(changed.supplies).toEqual([
        expect.objectContaining({ supplyId: bottle.id, name: bottle.name, unitsPerSale: 2 }),
      ])
      const changes = await owner.items.stockModeChanges(item.id)
      expect(changes).toHaveLength(1)
      expect(changes[0]).toMatchObject({
        before: { tracksOwnStock: true, supplies: [] },
        after: {
          tracksOwnStock: false,
          supplies: [expect.objectContaining({ supplyId: bottle.id, unitsPerSale: 2 })],
        },
      })
      expect((await supplyNow(bottle.id))?.usedBy).toEqual([
        { itemId: item.id, name: item.name, unitsPerSale: 2 },
      ])

      expect(await codeOf(staff.items.upsert({ ...input, tracksOwnStock: false }))).toBe(
        'permission_denied',
      )
      expect(await codeOf(staff.items.stockModeChanges(item.id))).toBe('permission_denied')
    })

    it('refuses bad supply settings on an item', async () => {
      const bottle = await owner.supplies.upsert(newSupply())
      const use = (unitsPerSale: number) => [{ supplyId: bottle.id, unitsPerSale }]
      expect(await codeOf(owner.items.upsert(newItem({ supplies: use(0) })))).toBe('validation')
      expect(await codeOf(owner.items.upsert(newItem({ supplies: use(1.5) })))).toBe('validation')
      expect(await codeOf(owner.items.upsert(newItem({ supplies: [...use(1), ...use(2)] })))).toBe(
        'validation',
      )
      expect(
        await codeOf(
          owner.items.upsert(
            newItem({ supplies: [{ supplyId: crypto.randomUUID(), unitsPerSale: 1 }] }),
          ),
        ),
      ).toBe('not_found')
      // An opening count needs the item to count its own stock.
      expect(await codeOf(owner.items.upsert(newItem({ openingQuantity: 5 })))).toBe('validation')
    })

    // --- Restock, adjust, archive ------------------------------------------------

    it('restocks and adjusts supplies like items, in the same permanent ledger', async () => {
      const bottle = await owner.supplies.upsert(newSupply({ openingQuantity: 100 }))
      const drink = await owner.items.upsert(
        newItem({ supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }] }),
      )
      await owner.stock.restock({
        clientId: crypto.randomUUID(),
        receivedOn: today,
        supplier: 'Glassworks',
        note: '',
        lines: [{ supplyId: bottle.id, quantity: 500, unitCost: 5500 }],
      })
      expect((await supplyNow(bottle.id))?.quantity).toBe(600)

      expect(
        await owner.stock.adjust({
          supplyId: bottle.id,
          countedQuantity: 590,
          expectedQuantity: 600,
          reason: 'damaged',
          note: 'Broken in the store',
        }),
      ).toEqual({ quantity: 590 })
      const stale = await errorOf(
        owner.stock.adjust({
          supplyId: bottle.id,
          countedQuantity: 1,
          expectedQuantity: 600,
          reason: 'miscount',
          note: '',
        }),
      )
      expect(stale.code).toBe('conflict')
      expect(stale.details?.quantity).toBe(590)
      await expectSupplyLedgerMatches(bottle.id)

      // An item whose own stock isn't counted is restocked through its supplies.
      const line = { itemId: drink.id, quantity: 5, unitCost: null }
      expect(
        await codeOf(
          owner.stock.restock({
            clientId: crypto.randomUUID(),
            receivedOn: today,
            supplier: '',
            note: '',
            lines: [line],
          }),
        ),
      ).toBe('stock_not_counted')
      expect(
        await codeOf(
          owner.stock.adjust({
            itemId: drink.id,
            countedQuantity: 5,
            expectedQuantity: 0,
            reason: 'miscount',
            note: '',
          }),
        ),
      ).toBe('stock_not_counted')
      expect(
        await codeOf(
          staff.stock.adjust({
            supplyId: bottle.id,
            countedQuantity: 1,
            expectedQuantity: 590,
            reason: 'miscount',
            note: '',
          }),
        ),
      ).toBe('permission_denied')
    })

    it('lets the owner count archived stock, but never restock it', async () => {
      const supply = await owner.supplies.upsert(newSupply({ openingQuantity: 40 }))
      await owner.supplies.archive(supply.id)
      // Leftover stock of something no longer used can be counted down to zero.
      expect(
        await owner.stock.adjust({
          supplyId: supply.id,
          countedQuantity: 0,
          expectedQuantity: 40,
          reason: 'expired',
          note: '',
        }),
      ).toEqual({ quantity: 0 })
      expect(
        await codeOf(
          owner.stock.restock({
            clientId: crypto.randomUUID(),
            receivedOn: today,
            supplier: '',
            note: '',
            lines: [{ supplyId: supply.id, quantity: 5, unitCost: null }],
          }),
        ),
      ).toBe('item_archived')

      const item = await owner.items.upsert(newItem({ tracksOwnStock: true, openingQuantity: 6 }))
      await owner.items.archive(item.id)
      expect(
        await owner.stock.adjust({
          itemId: item.id,
          countedQuantity: 0,
          expectedQuantity: 6,
          reason: 'damaged',
          note: '',
        }),
      ).toEqual({ quantity: 0 })
      await expectSupplyLedgerMatches(supply.id)
    })

    it('never archives a supply that items on sale still use', async () => {
      const bottle = await owner.supplies.upsert(newSupply())
      const input = newItem({ supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }] })
      await owner.items.upsert(input)
      expect(await codeOf(owner.supplies.archive(bottle.id))).toBe('supply_in_use')

      await owner.items.upsert({ ...input, supplies: [] })
      await owner.supplies.archive(bottle.id)
      expect((await supplyNow(bottle.id))?.active).toBe(false)
      // Archived: hidden from staff, and it can't be chosen on an item.
      expect(await supplyNow(bottle.id, staff)).toBeUndefined()
      expect(
        await codeOf(
          owner.items.upsert(newItem({ supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }] })),
        ),
      ).toBe('item_archived')
      await owner.supplies.restore(bottle.id)
      expect((await supplyNow(bottle.id, staff))?.active).toBe(true)
    })

    // --- Dashboard and reports -----------------------------------------------------

    it.skipIf(!has('orders', 'dashboard', 'reports'))(
      'lists low supplies on the dashboard, and reports supplies used by item',
      async () => {
        const bottle = await owner.supplies.upsert(
          newSupply({ openingQuantity: 40, lowStockLevel: 30 }),
        )
        const use = [{ supplyId: bottle.id, unitsPerSale: 1 }]
        const coke = await owner.items.upsert(newItem({ supplies: use }))
        const fanta = await owner.items.upsert(newItem({ supplies: use }))
        expect(
          (await owner.reports.dashboard()).lowSupplies.some((supply) => supply.id === bottle.id),
        ).toBe(false)

        await sell(staff, [
          { itemId: coke.id, quantity: 8 },
          { itemId: fanta.id, quantity: 4 },
        ])
        const voided = await sell(staff, [{ itemId: coke.id, quantity: 3 }])
        await owner.orders.void({ orderId: voided.id, reason: 'Contract' })

        const low = (await owner.reports.dashboard()).lowSupplies
        expect(low.find((supply) => supply.id === bottle.id)?.quantity).toBe(28)

        // The voided order used nothing.
        const report = await owner.reports.summary({ from: today, to: today })
        expect(report.supplies.find((supply) => supply.supplyId === bottle.id)).toEqual({
          supplyId: bottle.id,
          name: bottle.name,
          unit: 'bottle',
          used: 12,
          remaining: 28,
          byItem: [
            { itemId: coke.id, name: coke.name, used: 8 },
            { itemId: fanta.id, name: fanta.name, used: 4 },
          ],
        })
        expect(report.stockValue?.suppliesAtCost).toBeGreaterThanOrEqual(28 * 6000)
        expect(await codeOf(staff.reports.summary({ from: today, to: today }))).toBe(
          'permission_denied',
        )
      },
    )

    it('deletes an archived item: all of it if never sold, only from the lists if it was', async () => {
      const typo = await owner.items.upsert(
        newItem({ tracksOwnStock: true, openingQuantity: 5, costPrice: 4000 }),
      )
      expect(await codeOf(owner.items.delete(typo.id))).toBe('archive_first')
      await owner.items.archive(typo.id)
      expect(await codeOf(staff.items.delete(typo.id))).toBe('permission_denied')
      expect(await owner.items.delete(typo.id)).toEqual({ outcome: 'deleted' })
      expect((await owner.items.list()).some((item) => item.id === typo.id)).toBe(false)
      expect((await owner.stock.movements({ itemId: typo.id })).total).toBe(0)
      expect(await codeOf(owner.items.delete(typo.id))).toBe('not_found')

      // Sold: it leaves the lists for good, its sale stays, and its stock goes to 0.
      const sold = await owner.items.upsert(newItem({ tracksOwnStock: true, openingQuantity: 5 }))
      const order = await sell(staff, [{ itemId: sold.id, quantity: 1 }])
      await owner.items.archive(sold.id)
      expect(await owner.items.delete(sold.id)).toEqual({ outcome: 'removed' })
      expect((await owner.items.list()).some((item) => item.id === sold.id)).toBe(false)
      expect((await owner.orders.get(order.id)).lines[0]?.name).toBe(sold.name)
      const { rows } = await owner.stock.movements({ itemId: sold.id })
      expect(rows.find((move) => move.type === 'adjustment')).toMatchObject({
        delta: -4,
        reason: 'other',
        note: 'Deleted from the item list',
      })
      expect(await codeOf(owner.items.restore(sold.id))).toBe('not_found')
      expect(await codeOf(owner.items.upsert({ ...newItem(), itemId: sold.id }))).toBe('not_found')
      expect(await codeOf(owner.items.delete(sold.id))).toBe('not_found')
      // Its name is free again.
      await owner.items.upsert(newItem({ name: sold.name }))

      const held = await owner.items.upsert(newItem({ tracksOwnStock: true, openingQuantity: 5 }))
      const hold = await staff.held.save({
        lines: [{ itemId: held.id, quantity: 1 }],
        customerName: '',
        customerPhone: '',
        note: '',
      })
      await owner.items.archive(held.id)
      expect(await codeOf(owner.items.delete(held.id))).toBe('in_held_order')
      await staff.held.discard(hold.id)
      expect(await owner.items.delete(held.id)).toEqual({ outcome: 'deleted' })
    })

    it('deletes an archived supply once no item uses it', async () => {
      const spare = await owner.supplies.upsert(newSupply({ openingQuantity: 12 }))
      expect(await codeOf(owner.supplies.delete(spare.id))).toBe('archive_first')
      await owner.supplies.archive(spare.id)
      expect(await owner.supplies.delete(spare.id)).toEqual({ outcome: 'deleted' })
      expect((await owner.supplies.list()).some((supply) => supply.id === spare.id)).toBe(false)
      expect((await owner.stock.movements({ supplyId: spare.id })).total).toBe(0)

      // Still used by an item (even an archived one): it stays.
      const bottle = await owner.supplies.upsert(newSupply({ openingQuantity: 10 }))
      const drink = await owner.items.upsert(
        newItem({ supplies: [{ supplyId: bottle.id, unitsPerSale: 1 }] }),
      )
      await sell(staff, [{ itemId: drink.id, quantity: 1 }])
      await owner.items.archive(drink.id)
      await owner.supplies.archive(bottle.id)
      expect(await codeOf(owner.supplies.delete(bottle.id))).toBe('supply_in_use')

      // Once the drink is deleted, the bottle a sale used goes from the lists too.
      expect(await owner.items.delete(drink.id)).toEqual({ outcome: 'removed' })
      expect(await owner.supplies.delete(bottle.id)).toEqual({ outcome: 'removed' })
      expect((await owner.supplies.list()).some((supply) => supply.id === bottle.id)).toBe(false)
      const { rows } = await owner.stock.movements({ supplyId: bottle.id })
      expect(rows.find((move) => move.type === 'adjustment')).toMatchObject({
        delta: -9,
        note: 'Deleted from the supply list',
      })
      expect(await codeOf(owner.supplies.restore(bottle.id))).toBe('not_found')
    })

    it('renames, merges and removes categories', async () => {
      const juices = `Juices ${tag()}`
      const drinks = `Drinks ${tag()}`
      const orange = await owner.items.upsert(newItem({ category: juices }))
      const apple = await owner.items.upsert(newItem({ category: juices }))
      const cola = await owner.items.upsert(newItem({ category: drinks }))
      await owner.items.archive(apple.id)
      const categoryOf = async (itemId: string) => (await itemNow(itemId))?.category

      expect(await codeOf(staff.items.renameCategory({ from: juices, to: drinks }))).toBe(
        'permission_denied',
      )
      // Into an existing category, however it is typed: archived items move too.
      expect(await owner.items.renameCategory({ from: juices, to: drinks.toUpperCase() })).toEqual({
        changed: 2,
      })
      expect(await categoryOf(orange.id)).toBe(drinks)
      expect(await categoryOf(apple.id)).toBe(drinks)

      expect(await owner.items.renameCategory({ from: drinks, to: `${drinks} 2` })).toEqual({
        changed: 3,
      })
      expect(await categoryOf(cola.id)).toBe(`${drinks} 2`)
      expect(await owner.items.renameCategory({ from: `${drinks} 2`, to: '' })).toEqual({
        changed: 3,
      })
      expect(await categoryOf(cola.id)).toBeNull()
      expect(await codeOf(owner.items.renameCategory({ from: juices, to: 'Food' }))).toBe(
        'not_found',
      )
      expect(await codeOf(owner.items.renameCategory({ from: 'x', to: 'y'.repeat(41) }))).toBe(
        'validation',
      )
    })
  })
}
