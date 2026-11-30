import { Pencil, Trash2 } from 'lucide-react'
import { useMemo, useState, type KeyboardEvent } from 'react'
import type { Item } from '@/api/types'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { DataTable } from '@/components/DataTable'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { SkeletonList } from '@/components/Skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { TextField } from '@/components/TextField'
import { useToast } from '@/components/toast-context'
import { STOCK_LIMITS } from '@/domain/stock'
import { userMessage } from '@/lib/errors'
import { useOnlineStatus } from '@/lib/useOnlineStatus'
import { categoriesOf, useItems, useRenameCategory } from './api'

interface Category {
  name: string
  onSale: number
  archived: number
}

function categoryList(items: readonly Item[]): Category[] {
  return categoriesOf(items).map((name) => {
    const inIt = items.filter((item) => item.category === name)
    return {
      name,
      onSale: inIt.filter((item) => item.active).length,
      archived: inIt.filter((item) => !item.active).length,
    }
  })
}

function countLabel({ onSale, archived }: Category): string {
  const parts = []
  if (onSale > 0) parts.push(`${onSale} on sale`)
  if (archived > 0) parts.push(`${archived} archived`)
  return parts.join(' · ')
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

type Asking = { kind: 'rename' | 'remove'; category: Category } | null

/**
 * The owner's categories (/owner/items/categories). A category is only a name
 * on items, so it lives as long as an item has it: renaming fixes or merges
 * one, removing one leaves its items with no category.
 */
export default function CategoriesPage() {
  const items = useItems()
  const rename = useRenameCategory()
  const toast = useToast()
  const online = useOnlineStatus()
  const [asking, setAsking] = useState<Asking>(null)
  const [newName, setNewName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()

  const categories = useMemo(() => categoryList(items.data ?? []), [items.data])
  const trimmed = newName.trim()
  const mergeInto =
    asking?.kind === 'rename'
      ? categories.find(
          (other) =>
            other.name !== asking.category.name &&
            other.name.toLowerCase() === trimmed.toLowerCase(),
        )
      : undefined

  const open = (kind: 'rename' | 'remove', category: Category) => {
    setNewName(kind === 'rename' ? category.name : '')
    setNameError(undefined)
    setAsking({ kind, category })
  }

  const save = async () => {
    if (!asking) return
    const from = asking.category.name
    const to = asking.kind === 'remove' ? '' : trimmed
    if (asking.kind === 'rename') {
      if (!to) return setNameError('Enter the new name.')
      if (to.length > STOCK_LIMITS.categoryMax) {
        return setNameError(`Use at most ${STOCK_LIMITS.categoryMax} characters.`)
      }
      if (to === from) return setNameError('That is its name already.')
    }
    try {
      await rename.mutateAsync({ from, to })
      setAsking(null)
      toast({
        title:
          asking.kind === 'remove'
            ? `${from} removed`
            : mergeInto
              ? `${from} moved into ${mergeInto.name}`
              : `${from} renamed to ${to}`,
        tone: 'success',
      })
    } catch (thrown) {
      setAsking(null)
      const message = userMessage(thrown)
      toast({ title: message.title, description: message.description, tone: 'error' })
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      void save()
    }
  }

  let body
  if (items.isPending) {
    body = <SkeletonList rows={4} label="Loading categories" />
  } else if (items.isError) {
    body = (
      <Panel>
        <ErrorState error={items.error} onRetry={() => void items.refetch()} />
      </Panel>
    )
  } else if (categories.length === 0) {
    body = (
      <Panel>
        <EmptyState
          title="No categories yet"
          description="Give an item a category when you add or edit it."
        />
      </Panel>
    )
  } else {
    const actions = (category: Category, size: 'sm' | 'md') => (
      <div className="flex flex-wrap justify-end gap-1">
        <Button
          variant="ghost"
          size={size}
          disabled={!online}
          onClick={() => open('rename', category)}
          aria-label={`Rename ${category.name}`}
          leadingIcon={<Pencil aria-hidden="true" className="icon" />}
        >
          Rename
        </Button>
        <Button
          variant="ghost"
          size={size}
          disabled={!online}
          onClick={() => open('remove', category)}
          aria-label={`Remove ${category.name}`}
          leadingIcon={<Trash2 aria-hidden="true" className="icon" />}
        >
          Remove
        </Button>
      </div>
    )
    body = (
      <DataTable
        caption="Categories"
        rows={categories}
        rowKey={(category) => category.name}
        columns={[
          { key: 'name', header: 'Category', className: 'font-medium', cell: (c) => c.name },
          { key: 'on_sale', header: 'On sale', align: 'right', cell: (c) => c.onSale },
          { key: 'archived', header: 'Archived', align: 'right', cell: (c) => c.archived },
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (c) => actions(c, 'sm'),
          },
        ]}
        mobileRow={(category) => (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
            <div className="flex min-w-0 flex-1 basis-40 flex-col">
              <span className="text-body font-medium break-words text-ink">{category.name}</span>
              <span className="text-label text-ink-muted">{countLabel(category)}</span>
            </div>
            {actions(category, 'md')}
          </div>
        )}
      />
    )
  }

  const total = asking ? asking.category.onSale + asking.category.archived : 0

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <PageHeader
        back={{ to: '/owner/items', label: 'Items' }}
        title="Categories"
        subtitle="Rename a category to fix it, or to merge it into another. Remove one you no longer use: its items stay, with no category."
      />
      {body}

      <ConfirmDialog
        open={asking?.kind === 'rename'}
        onOpenChange={(next) => (next ? undefined : setAsking(null))}
        title={`Rename ${asking?.category.name ?? ''}`}
        description={`The new name goes on its ${plural(total, 'item')}, archived ones too.`}
        confirmLabel="Rename"
        loading={rename.isPending}
        onConfirm={() => void save()}
      >
        <TextField
          label="New name"
          required
          autoComplete="off"
          maxLength={STOCK_LIMITS.categoryMax + 10}
          value={newName}
          onChange={(event) => {
            setNewName(event.target.value)
            setNameError(undefined)
          }}
          onKeyDown={onKeyDown}
          error={nameError}
          hint={
            mergeInto
              ? `${mergeInto.name} already exists: the two become one.`
              : 'Pick the name of another category to merge the two.'
          }
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={asking?.kind === 'remove'}
        onOpenChange={(next) => (next ? undefined : setAsking(null))}
        title={`Remove ${asking?.category.name ?? ''}?`}
        description={`Its ${plural(total, 'item')} stay, with no category. You can give them a new one by editing them.`}
        confirmLabel="Remove"
        tone="danger"
        loading={rename.isPending}
        onConfirm={() => void save()}
      />
    </div>
  )
}
