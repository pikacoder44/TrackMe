'use client'

import dynamic from 'next/dynamic'
import { BarChart3 } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'

const WeeklyAreaChart = dynamic(() => import('./weekly-area-chart'), {
  ssr: false,
  loading: () => <Skeleton className="h-72 w-full" />,
})

export interface DailyMetric {
  day: string
  hours: number
}

interface WeeklyChartProps {
  data: DailyMetric[]
}

export function WeeklyChart({ data }: WeeklyChartProps) {
  const workedDays = (data || []).filter((entry) => entry.hours > 0)

  if (workedDays.length === 0) {
    return (
      <EmptyState
        icon={BarChart3}
        title="No hours logged in this period"
        description="Daily hours show up here once your team logs work."
        className="h-72"
      />
    )
  }

  const average =
    workedDays.reduce((total, entry) => total + entry.hours, 0) /
    workedDays.length

  return <WeeklyAreaChart data={data} average={average} />
}
