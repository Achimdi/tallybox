import {
  canOpenBranch,
  isValidBranchCode,
  isValidMaxBranches,
  mainBranch,
  normalizeBranchCode,
  sortBranches,
  suggestBranchCode,
} from '@/domain/branches'
import { describe, expect, it } from 'vitest'

const branch = (id: string, name: string, isDefault = false, active = true) => ({
  id,
  name,
  isDefault,
  active,
})

describe('branch codes', () => {
  it('accepts lowercase letters, digits and inner hyphens, 2 to 20 characters', () => {
    for (const code of ['ab', 'lekki', 'ikeja-2', 'a'.repeat(20)]) {
      expect(isValidBranchCode(code), code).toBe(true)
    }
    for (const code of ['a', 'Lekki', '-lekki', 'lekki-', 'lekki phase', 'a'.repeat(21)]) {
      expect(isValidBranchCode(code), code).toBe(false)
    }
  })

  it('normalizes what people type', () => {
    expect(normalizeBranchCode('  LEKKI ')).toBe('lekki')
  })

  it('suggests a code from the name', () => {
    expect(suggestBranchCode('Lekki Phase 1')).toBe('lekki-phase-1')
    expect(suggestBranchCode('  Café Ikoyi!! ')).toBe('cafe-ikoyi')
    expect(suggestBranchCode('A very long branch name indeed')).toBe('a-very-long-branch-n')
    expect(isValidBranchCode(suggestBranchCode('Victoria Island branch'))).toBe(true)
  })
})

describe('branch limits', () => {
  it('accepts whole numbers from 1 to 100', () => {
    expect(isValidMaxBranches(1)).toBe(true)
    expect(isValidMaxBranches(100)).toBe(true)
    expect(isValidMaxBranches(0)).toBe(false)
    expect(isValidMaxBranches(2.5)).toBe(false)
    expect(isValidMaxBranches(101)).toBe(false)
  })

  it('opens a branch only when switched on and a slot is free', () => {
    const branches = [branch('a', 'Main', true), branch('b', 'Lekki', false, false)]
    expect(canOpenBranch({ enabled: false, maxBranches: 5 }, branches, { adding: true })).toBe(
      'branches_not_enabled',
    )
    expect(canOpenBranch({ enabled: true, maxBranches: 1 }, branches, { adding: true })).toBe(
      'branch_limit',
    )
    expect(canOpenBranch({ enabled: true, maxBranches: 2 }, branches, { adding: false })).toBe('ok')
  })
})

describe('ordering', () => {
  it('puts the main branch first, then by name', () => {
    const sorted = sortBranches([
      branch('c', 'yaba'),
      branch('a', 'Main', true),
      branch('b', 'Lekki'),
    ])
    expect(sorted.map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
    expect(mainBranch(sorted)?.id).toBe('a')
  })
})
