"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, TrendingDown, TrendingUp, Minus } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import type { TeamActivitySummary } from "@/lib/team-activity";

export function formatDuration(totalSeconds: number) {
  const minutes = Math.round(totalSeconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

function TrendBadge({ summary }: { summary: TeamActivitySummary }) {
  if (summary.trend === "none") return null;
  const { trend, changePercent } = summary;
  const Icon =
    trend === "up" ? TrendingUp : trend === "down" ? TrendingDown : Minus;
  const tone =
    trend === "up"
      ? "bg-emerald-50 text-emerald-700"
      : trend === "down"
        ? "bg-rose-50 text-rose-700"
        : "bg-slate-100 text-slate-600";
  const text =
    changePercent === null
      ? "New activity"
      : trend === "flat"
        ? "No change"
        : `${Math.abs(changePercent)}% ${trend === "up" ? "more" : "less"}`;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${tone}`}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {text} than the previous 7 days
    </span>
  );
}

export function TeamActivityChart({ summary }: { summary: TeamActivitySummary }) {
  const hasData = summary.totalSeconds > 0;

  return (
    <Card className="shadow-sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Team activity</CardTitle>
            <CardDescription>
              Time worked per day, last 7 days
              {hasData ? ` · ${formatDuration(summary.totalSeconds)} total` : ""}
            </CardDescription>
          </div>
          <TrendBadge summary={summary} />
        </div>
      </CardHeader>
      <CardContent>
        {hasData ? (
          <div
            className="h-64 w-full"
            role="img"
            aria-label={`Team time worked per day. ${summary.days
              .map((d) => `${d.fullLabel}: ${formatDuration(d.seconds)}`)
              .join(", ")}`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={summary.days}
                margin={{ top: 12, right: 12, left: -16, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="teamActivity" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                  unit="h"
                  allowDecimals={false}
                />
                <Tooltip
                  cursor={{ stroke: "var(--border)" }}
                  contentStyle={{
                    backgroundColor: "var(--popover)",
                    borderColor: "var(--border)",
                    borderRadius: "12px",
                    color: "var(--popover-foreground)",
                    fontSize: "12px",
                    boxShadow: "0 8px 24px -12px rgb(15 23 42 / 0.3)",
                  }}
                  labelFormatter={(_label, items) =>
                    items?.[0]?.payload?.fullLabel ?? _label
                  }
                  formatter={(_value, _name, item) => [
                    formatDuration(item.payload.seconds),
                    "Time worked",
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="hours"
                  stroke="var(--chart-1)"
                  strokeWidth={2.5}
                  fill="url(#teamActivity)"
                  dot={{ r: 3, fill: "var(--chart-1)", strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                  animationDuration={700}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            icon={BarChart3}
            title="No activity yet"
            description="Time worked by your team shows up here after shifts end."
            className="h-64"
          />
        )}
      </CardContent>
    </Card>
  );
}
