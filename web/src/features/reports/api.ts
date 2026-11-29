import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useApi } from '@/api/context'
import type { ReportRange } from '@/domain/salesReport'

/**
 * The owner's sales report for a range, for one branch or all (null). Keeps
 * showing the last one while a new range loads.
 */
export function useSalesReport(
  range: ReportRange,
  enabled: boolean,
  branchId: string | null = null,
) {
  const api = useApi()
  return useQuery({
    queryKey: ['reports', 'summary', range, branchId ?? 'all'],
    queryFn: () => api.reports.summary(range, branchId),
    placeholderData: keepPreviousData,
    enabled,
  })
}
