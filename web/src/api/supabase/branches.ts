import { z } from 'zod'
import { sortBranches } from '@/domain/branches'
import { AppError } from '@/lib/errors'
import type { Branch, BranchesApi } from '../types'
import {
  callRpc,
  isUuid,
  readQuery,
  requireSignedInRole,
  type SupabaseApiOptions,
  type TallyboxClient,
} from './client'

/**
 * Branches on Supabase. Row Level Security shows staff only open branches and
 * owners all of them; every change goes through a database function.
 */

const branchRow = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  is_default: z.boolean(),
  active: z.boolean(),
})

function toBranch(row: z.infer<typeof branchRow>): Branch {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    address: row.address,
    phone: row.phone,
    isDefault: row.is_default,
    active: row.active,
  }
}

/** The branches this person may see: the main branch first, then by name. */
export async function readBranches(
  client: TallyboxClient,
  options: Pick<SupabaseApiOptions, 'isOnline'>,
): Promise<Branch[]> {
  const rows = await readQuery(
    options,
    client.from('branches').select('id, name, code, address, phone, is_default, active'),
    z.array(branchRow),
  )
  return sortBranches(rows.map(toBranch))
}

/**
 * The branch asked about, or the main branch when none is given. A branch this
 * person can't see (another business's, or closed for staff) is not found.
 */
export async function branchFor(
  client: TallyboxClient,
  options: Pick<SupabaseApiOptions, 'isOnline'>,
  branchId: string | null | undefined,
): Promise<Branch> {
  if (branchId && !isUuid(branchId)) throw new AppError('not_found')
  const branches = await readBranches(client, options)
  const branch = branchId
    ? branches.find((candidate) => candidate.id === branchId)
    : branches.find((candidate) => candidate.isDefault)
  if (!branch) throw new AppError('not_found')
  return branch
}

export function createBranchesApi(
  client: TallyboxClient,
  options: SupabaseApiOptions,
): BranchesApi {
  const ownerBranch = async (branchId: string) => {
    const branch = (await readBranches(client, options)).find(
      (candidate) => candidate.id === branchId,
    )
    if (!branch) throw new AppError('not_found')
    return branch
  }

  return {
    async list() {
      await requireSignedInRole(client, ['owner', 'staff'])
      return readBranches(client, options)
    },

    async create(input) {
      await requireSignedInRole(client, ['owner'])
      await callRpc(
        client,
        options,
        'create_branch',
        {
          p_branch_id: input.branchId,
          p_name: input.name,
          p_code: input.code,
          p_address: input.address,
          p_phone: input.phone,
        },
        z.string(),
      )
      return ownerBranch(input.branchId)
    },

    async update(input) {
      await requireSignedInRole(client, ['owner'])
      if (!isUuid(input.branchId)) throw new AppError('not_found')
      await callRpc(
        client,
        options,
        'update_branch',
        {
          p_branch_id: input.branchId,
          p_name: input.name,
          p_code: input.code,
          p_address: input.address,
          p_phone: input.phone,
        },
        z.unknown(),
      )
      return ownerBranch(input.branchId)
    },

    async setActive({ branchId, active }) {
      await requireSignedInRole(client, ['owner'])
      if (!isUuid(branchId)) throw new AppError('not_found')
      await callRpc(
        client,
        options,
        'set_branch_active',
        { p_branch_id: branchId, p_active: active },
        z.unknown(),
      )
      return ownerBranch(branchId)
    },

    async setDefault(branchId) {
      await requireSignedInRole(client, ['owner'])
      if (!isUuid(branchId)) throw new AppError('not_found')
      await callRpc(client, options, 'set_default_branch', { p_branch_id: branchId }, z.unknown())
    },
  }
}
