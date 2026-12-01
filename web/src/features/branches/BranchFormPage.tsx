import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate, useParams } from 'react-router'
import { z } from 'zod'
import type { Branch } from '@/api/types'
import { ActionBar } from '@/components/ActionBar'
import { ErrorBanner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { Skeleton } from '@/components/Skeleton'
import { ErrorState } from '@/components/states'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import {
  BRANCH_LIMITS,
  isValidBranchCode,
  normalizeBranchCode,
  suggestBranchCode,
} from '@/domain/branches'
import { AppError, toAppError, userMessage } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { useBranches, useCreateBranch, useUpdateBranch } from './api'

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter the branch name.')
    .max(BRANCH_LIMITS.nameMax, `Use at most ${BRANCH_LIMITS.nameMax} characters.`),
  code: z
    .string()
    .trim()
    .refine(
      (value) => isValidBranchCode(normalizeBranchCode(value)),
      'Use 2 to 20 lowercase letters, digits or hyphens, like lekki or ikeja-2.',
    ),
  address: z
    .string()
    .trim()
    .max(BRANCH_LIMITS.addressMax, `Use at most ${BRANCH_LIMITS.addressMax} characters.`),
  phone: z
    .string()
    .trim()
    .max(BRANCH_LIMITS.phoneMax, `Use at most ${BRANCH_LIMITS.phoneMax} characters.`),
})

type FormValues = z.infer<typeof schema>

function BranchForm({ branch }: { branch: Branch | null }) {
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const create = useCreateBranch()
  const update = useUpdateBranch()
  const [newId] = useState(() => crypto.randomUUID())
  const [error, setError] = useState<AppError | null>(null)
  // The code follows the name until the owner types one of their own.
  const [codeTouched, setCodeTouched] = useState(branch !== null)
  const editing = branch !== null

  const {
    register,
    handleSubmit,
    setValue,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: branch?.name ?? '',
      code: branch?.code ?? '',
      address: branch?.address ?? '',
      phone: branch?.phone ?? '',
    },
  })

  const nameField = register('name', {
    onChange: (event: { target: { value: string } }) => {
      if (!codeTouched) setValue('code', suggestBranchCode(event.target.value))
    },
  })
  const codeField = register('code', { onChange: () => setCodeTouched(true) })

  const onSubmit = handleSubmit(async (values) => {
    setError(null)
    const input = {
      branchId: branch?.id ?? newId,
      name: values.name,
      code: normalizeBranchCode(values.code),
      address: values.address,
      phone: values.phone,
    }
    try {
      const saved = editing ? await update.mutateAsync(input) : await create.mutateAsync(input)
      toast({ title: editing ? 'Branch saved' : 'Branch added', tone: 'success' })
      await navigate(`/owner/branches/${saved.id}`, { replace: true })
    } catch (thrown) {
      const appError = toAppError(thrown)
      const message = userMessage(appError)
      if (appError.code === 'branch_name_taken' || appError.code === 'branch_code_taken') {
        setFieldError(
          appError.code === 'branch_name_taken' ? 'name' : 'code',
          { message: `${message.title}. ${message.description}` },
          { shouldFocus: true },
        )
      } else {
        setError(appError)
      }
    }
  })

  return (
    <form
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      className="flex flex-col gap-5 desk:gap-4"
    >
      <ErrorBanner error={error} />
      <Panel padding="lg">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="Name"
            required
            autoComplete="off"
            placeholder="Lekki"
            error={errors.name?.message}
            {...nameField}
          />
          <TextField
            label="Short code"
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="lekki"
            hint="Unique in your business, for example on exports. Lowercase letters, digits and hyphens."
            error={errors.code?.message}
            {...codeField}
          />
          <TextField
            label="Address"
            className="sm:col-span-2"
            autoComplete="off"
            optional
            hint="Printed on this branch's receipts."
            error={errors.address?.message}
            {...register('address')}
          />
          <TextField
            label="Phone"
            type="tel"
            autoComplete="off"
            optional
            hint="Printed on this branch's receipts instead of the business's."
            error={errors.phone?.message}
            {...register('phone')}
          />
        </div>
      </Panel>
      <ActionBar>
        <Button
          type="submit"
          size="lg"
          loading={isSubmitting}
          loadingLabel="Saving…"
          disabled={!online}
        >
          {editing ? 'Save changes' : 'Add branch'}
        </Button>
      </ActionBar>
    </form>
  )
}

/** Add a branch (/owner/branches/new) or edit one (/owner/branches/:branchId/edit). */
export default function BranchFormPage() {
  const { branchId } = useParams()
  const branches = useBranches()
  const editing = branchId !== undefined
  const branch = editing
    ? (branches.data?.find((candidate) => candidate.id === branchId) ?? null)
    : null

  let body
  if (editing && branches.isPending) {
    body = (
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading branch</span>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-16 w-full" />
        ))}
      </div>
    )
  } else if (editing && branches.isError) {
    body = <ErrorState error={branches.error} onRetry={() => void branches.refetch()} />
  } else if (editing && !branch) {
    body = <ErrorState error={new AppError('not_found')} />
  } else {
    body = <BranchForm branch={branch} />
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 desk:gap-4">
      <PageHeader
        back={{
          to: editing ? `/owner/branches/${branchId}` : '/owner/branches',
          label: editing ? 'Branch' : 'Branches',
        }}
        title={editing ? 'Edit branch' : 'Add branch'}
      />
      {body}
    </div>
  )
}
