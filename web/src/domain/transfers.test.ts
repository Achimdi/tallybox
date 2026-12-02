import { describe, expect, it } from 'vitest'
import {
  canCancel,
  canDispatch,
  canReceive,
  dispatchProblem,
  formatTransferNumber,
  isOpenTransfer,
  missingOf,
  receiveProblem,
  totalMissing,
  transferLinesProblem,
} from './transfers'

const line = (
  id: string,
  quantityRequested: number,
  quantityDispatched: number | null = null,
  quantityReceived: number | null = null,
) => ({ id, quantityRequested, quantityDispatched, quantityReceived })

describe('transfers', () => {
  it('numbers transfers TR-0001 onwards', () => {
    expect(formatTransferNumber(1)).toBe('TR-0001')
    expect(formatTransferNumber(42)).toBe('TR-0042')
    expect(formatTransferNumber(12345)).toBe('TR-12345')
  })

  it('takes each item or supply once, in whole quantities from 1', () => {
    expect(transferLinesProblem([])).toBe('empty')
    expect(transferLinesProblem([{ quantity: 1 }])).toBe('target')
    expect(transferLinesProblem([{ itemId: 'a', supplyId: 'b', quantity: 1 }])).toBe('target')
    expect(
      transferLinesProblem([
        { itemId: 'a', quantity: 1 },
        { itemId: 'a', quantity: 2 },
      ]),
    ).toBe('duplicate')
    expect(transferLinesProblem([{ itemId: 'a', quantity: 0 }])).toBe('quantity')
    expect(transferLinesProblem([{ itemId: 'a', quantity: 1.5 }])).toBe('quantity')
    expect(transferLinesProblem([{ itemId: 'a', quantity: 1_000_001 }])).toBe('quantity')
    expect(
      transferLinesProblem(
        Array.from({ length: 101 }, (_, i) => ({ itemId: `i${i}`, quantity: 1 })),
      ),
    ).toBe('too_many')
    expect(
      transferLinesProblem([
        { itemId: 'a', quantity: 3 },
        { supplyId: 'a', quantity: 2 },
      ]),
    ).toBeNull()
  })

  it('sends up to what was asked for, on every line, and something in all', () => {
    const lines = [line('x', 5), line('y', 2)]
    expect(
      dispatchProblem(lines, [
        { lineId: 'x', quantity: 5 },
        { lineId: 'y', quantity: 2 },
      ]),
    ).toBeNull()
    expect(
      dispatchProblem(lines, [
        { lineId: 'x', quantity: 3 },
        { lineId: 'y', quantity: 0 },
      ]),
    ).toBeNull()
    expect(dispatchProblem(lines, [{ lineId: 'x', quantity: 5 }])).toBe('lines')
    expect(
      dispatchProblem(lines, [
        { lineId: 'x', quantity: 5 },
        { lineId: 'x', quantity: 5 },
      ]),
    ).toBe('lines')
    expect(
      dispatchProblem(lines, [
        { lineId: 'x', quantity: 6 },
        { lineId: 'y', quantity: 2 },
      ]),
    ).toBe('quantity')
    expect(
      dispatchProblem(lines, [
        { lineId: 'x', quantity: 0 },
        { lineId: 'y', quantity: 0 },
      ]),
    ).toBe('nothing')
  })

  it('receives up to what was sent, and asks why when anything is short', () => {
    const lines = [line('x', 5, 5), line('y', 2, 0), line('z', 4, 3)]
    const all = [
      { lineId: 'x', quantity: 5 },
      { lineId: 'z', quantity: 3 },
    ]
    expect(receiveProblem(lines, all, '')).toBeNull()
    // A line that sent nothing is not asked about.
    expect(receiveProblem(lines, [...all, { lineId: 'y', quantity: 0 }], '')).toBe('lines')
    expect(receiveProblem(lines, [{ lineId: 'x', quantity: 5 }], '')).toBe('lines')
    expect(
      receiveProblem(
        lines,
        [
          { lineId: 'x', quantity: 6 },
          { lineId: 'z', quantity: 3 },
        ],
        '',
      ),
    ).toBe('quantity')
    const short = [
      { lineId: 'x', quantity: 4 },
      { lineId: 'z', quantity: 3 },
    ]
    expect(receiveProblem(lines, short, '   ')).toBe('note')
    expect(receiveProblem(lines, short, 'One carton fell off the bike')).toBeNull()
    expect(receiveProblem(lines, short, 'x'.repeat(201))).toBe('note')
  })

  it('writes off what was sent and not received', () => {
    expect(missingOf(line('x', 30, 30, 28))).toBe(2)
    expect(missingOf(line('x', 30, 30, null))).toBe(0)
    expect(missingOf(line('x', 30, null, null))).toBe(0)
    expect(totalMissing([line('x', 30, 30, 28), line('y', 5, 5, 0), line('z', 1, 1, 1)])).toBe(7)
  })

  it('moves forward only: pending, in transit, received; or cancelled before dispatch', () => {
    expect([canDispatch('pending'), canCancel('pending'), canReceive('pending')]).toEqual([
      true,
      true,
      false,
    ])
    expect([canDispatch('in_transit'), canCancel('in_transit'), canReceive('in_transit')]).toEqual([
      false,
      false,
      true,
    ])
    for (const status of ['received', 'cancelled'] as const) {
      expect([canDispatch(status), canCancel(status), canReceive(status)]).toEqual([
        false,
        false,
        false,
      ])
    }
    expect(isOpenTransfer('pending')).toBe(true)
    expect(isOpenTransfer('in_transit')).toBe(true)
    expect(isOpenTransfer('received')).toBe(false)
  })
})
