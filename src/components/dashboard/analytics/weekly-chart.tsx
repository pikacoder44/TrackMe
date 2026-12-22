'use client'

import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { BarChart3 } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'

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

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 16, right: 12, left: -16, bottom: 0 }}>
          <defs>
            <linearGradient id="weeklyHours" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.35} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="day"
            tickFormatter={(value: string) => value.split(' ')[0]}
            tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            unit="h"
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ stroke: 'var(--border)' }}
            contentStyle={{
              backgroundColor: 'var(--popover)',
              borderColor: 'var(--border)',
              borderRadius: '12px',
              color: 'var(--popover-foreground)',
              fontSize: '12px',
              boxShadow: '0 8px 24px -12px rgb(15 23 42 / 0.3)',
            }}
            formatter={(value) => [`${value} hrs`, 'Hours worked']}
          />
          <ReferenceLine
            y={average}
            stroke="var(--muted-foreground)"
            strokeDasharray="4 4"
            label={{
              value: `Avg ${average.toFixed(1)}h`,
              position: 'insideTopRight',
              fontSize: 11,
              fill: 'var(--muted-foreground)',
            }}
          />
          <Area
            type="monotone"
            dataKey="hours"
            stroke="var(--chart-1)"
            strokeWidth={2.5}
            fill="url(#weeklyHours)"
            dot={{ r: 3, fill: 'var(--chart-1)', strokeWidth: 0 }}
            activeDot={{ r: 5 }}
            animationDuration={700}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
