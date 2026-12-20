'use client'

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { FolderKanban } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'

export interface ProjectMetric {
  name: string
  hours: number
}

interface ProjectChartProps {
  data: ProjectMetric[]
}

const MAX_BARS = 8

export function ProjectChart({ data }: ProjectChartProps) {
  if (!data || data.length === 0) {
    return (
      <EmptyState
        icon={FolderKanban}
        title="No project time yet"
        description="Hours by project appear once your team logs work."
        className="h-72"
      />
    )
  }

  const ranked = [...data].sort((a, b) => b.hours - a.hours).slice(0, MAX_BARS)

  return (
    <div className="w-full" style={{ height: Math.max(220, ranked.length * 44 + 40) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={ranked}
          layout="vertical"
          margin={{ top: 4, right: 40, left: 0, bottom: 0 }}
        >
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey="name"
            width={110}
            tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
            tickFormatter={(value: string) =>
              value.length > 14 ? `${value.slice(0, 13)}…` : value
            }
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
            contentStyle={{
              backgroundColor: 'var(--popover)',
              borderColor: 'var(--border)',
              borderRadius: '12px',
              color: 'var(--popover-foreground)',
              fontSize: '12px',
              boxShadow: '0 8px 24px -12px rgb(15 23 42 / 0.3)',
            }}
            formatter={(value) => [`${value} hrs`, 'Logged time']}
          />
          <Bar
            dataKey="hours"
            fill="var(--chart-1)"
            radius={[0, 6, 6, 0]}
            barSize={22}
            animationDuration={700}
          >
            <LabelList
              dataKey="hours"
              position="right"
              formatter={(value) => `${value}h`}
              style={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
