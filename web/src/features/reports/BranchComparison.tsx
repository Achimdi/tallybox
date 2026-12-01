import { useQueries } from '@tanstack/react-query'
import { useState } from 'react'
import { useApi } from '@/api/context'
import type { Branch } from '@/api/types'
import { SegmentedControl } from '@/components/SegmentedControl'
import { Skeleton } from '@/components/Skeleton'
import { ErrorState } from '@/components/states'
import { grossProfit, type ReportRange } from '@/domain/salesReport'
import { useItemCosts } from '@/features/items/api'
import { formatMoney } from '@/lib/money'
import { BarList, type BarRow } from './BarList'

type Metric = 'sales' | 'profit' | 'stock' | 'counts'

const METRICS: { value: Metric; label: string }[] = [
  { value: 'sales', label: 'Sales' },
  { value: 'profit', label: 'Profit' },
  { value: 'stock', label: 'Stock value' },
  { value: 'counts', label: 'Stock counts' },
]

const NOTES: Record<Metric, string> = {
  sales: 'Completed orders in the range. Voided orders are left out.',
  profit: 'Estimated: sales minus the cost price of what sold, for items that have a cost price.',
  stock: 'What each branch holds now, at cost price, for items that have one.',
  counts: 'How many times stock was counted and changed (adjusted) in the range.',
}

/** "All branches" in reports: the branches side by side, one measure at a time. */
export function BranchComparison({
  range,
  branches,
  currency,
}: {
  range: ReportRange
  branches: readonly Branch[]
  currency: string
}) {
  const api = useApi()
  const [metric, setMetric] = useState<Metric>('sales')
  const costs = useItemCosts()
  const reports = useQueries({
    queries: branches.map((branch) => ({
      queryKey: ['reports', 'summary', range, branch.id],
      queryFn: () => api.reports.summary(range, branch.id),
    })),
  })
  const counts = useQueries({
    queries: branches.map((branch) => ({
      queryKey: ['stock', 'movements', 'adjustment-count', range, branch.id],
      queryFn: () =>
        api.stock.movements({
          branchId: branch.id,
          type: 'adjustment',
          from: range.from,
          to: range.to,
          limit: 1,
        }),
    })),
  })

  const all = [...reports, ...counts, costs]
  const failed = all.find((query) => query.isError)
  const money = (minor: number) => formatMoney(minor, currency)

  let content
  if (failed) {
    content = (
      <ErrorState
        error={failed.error}
        onRetry={() => all.forEach((query) => void query.refetch())}
      />
    )
  } else if (all.some((query) => query.isPending)) {
    content = (
      <div role="status" className="flex flex-col gap-3">
        <span className="sr-only">Comparing branches</span>
        {branches.map((branch) => (
          <Skeleton key={branch.id} className="h-9 w-full" />
        ))}
      </div>
    )
  } else {
    const rows: BarRow[] = branches.map((branch, index) => {
      const report = reports[index]!.data!
      const name = `${branch.name}${branch.active ? '' : ' (closed)'}`
      if (metric === 'sales') {
        return {
          key: branch.id,
          label: name,
          value: report.sales,
          valueText: money(report.sales),
          detail: `${report.orders} ${report.orders === 1 ? 'order' : 'orders'}`,
        }
      }
      if (metric === 'profit') {
        const { profit } = grossProfit(report.items, costs.data ?? {})
        return { key: branch.id, label: name, value: profit, valueText: money(profit) }
      }
      if (metric === 'stock') {
        const value = report.stockValue?.atCost ?? 0
        return { key: branch.id, label: name, value, valueText: money(value) }
      }
      const total = counts[index]!.data!.total
      return { key: branch.id, label: name, value: total, valueText: String(total) }
    })
    content = (
      <BarList
        label={`Branches by ${METRICS.find((entry) => entry.value === metric)!.label.toLowerCase()}`}
        rows={[...rows].sort((a, b) => b.value - a.value)}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        label="Compare by"
        options={METRICS}
        value={metric}
        onChange={setMetric}
        className="sm:self-start"
      />
      {content}
      <p className="text-label font-normal text-ink-muted">{NOTES[metric]}</p>
    </div>
  )
}
