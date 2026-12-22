"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { useMounted } from "@/components/dashboard/use-mounted";
import { useMemo } from "react";
import Link from "next/link";
import { useLiveRefresh } from "@/components/dashboard/use-live-refresh";
import {
  aggregateEventsToAppUsage,
  formatDurationHHMMSS,
} from "@/lib/telemetry";
import {
  STATUS_CONFIG,
  useServerNow,
  formatLastSeen,
  PRODUCTIVITY_STYLES,
  SessionTimer,
  type ManagerActivityEvent,
  type EmployeeStatus,
} from "@/app/manager/dashboard-client";
import { Avatar } from "@/components/ui/avatar";
import { deriveLiveStatus, splitCurrentActivity } from "@/lib/live-status";
import { StatusBadge } from "@/components/ui/status-badge";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import {
  Sparkles,
  Monitor,
} from "lucide-react";

interface EmployeeDetailClientProps {
  employee: EmployeeStatus;
  asOf: string;
  freshSeconds: number;
  rawEvents: ManagerActivityEvent[];
  organizationId: string;
  organizationName: string;
}

export function EmployeeDetailClient({
  employee: serverEmployee,
  asOf,
  freshSeconds,
  rawEvents,
  organizationId,
  organizationName,
}: EmployeeDetailClientProps) {
  const mounted = useMounted();
  const now = useServerNow(asOf);
  const employee = useMemo(
    () => ({
      ...serverEmployee,
      status: now ? deriveLiveStatus(serverEmployee.live, now, freshSeconds * 1000) : serverEmployee.status,
    }),
    [serverEmployee, now, freshSeconds],
  );
  useLiveRefresh(organizationId, `employee:${employee.userId}`);

  const employeeEvents = useMemo(() => {
    return rawEvents.filter((e) => e.userId === employee.userId);
  }, [rawEvents, employee.userId]);
  const { current, history } = useMemo(
    () => splitCurrentActivity(employeeEvents, employee.status, now, freshSeconds * 1000),
    [employeeEvents, employee.status, now, freshSeconds],
  );

  const appUsage = useMemo(() => {
    return aggregateEventsToAppUsage(
      employeeEvents.map((e) => ({
        app_name: e.appName,
        event_type: e.eventType,
      })),
    );
  }, [employeeEvents]);

  const productivityScore = useMemo(() => {
    const totalSec = appUsage.entries.reduce((s, e) => s + e.seconds, 0);
    const productiveSec = appUsage.entries
      .filter((e) => e.productivity === "Productive")
      .reduce((s, e) => s + e.seconds, 0);
    return totalSec > 0 ? Math.round((productiveSec / totalSec) * 100) : 0;
  }, [appUsage]);

  const statusConfig = STATUS_CONFIG[employee.status];

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center">
        <Breadcrumbs
          className="mb-0"
          items={[
            { label: "Team overview", href: "/manager" },
            { label: employee.name },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden text-sm text-slate-500 md:inline">
            {organizationName}
          </span>
          <Link
            href="/manager/members"
            className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-card px-3 text-sm font-medium text-slate-700  hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Approvals
          </Link>
        </div>
      </div>

      <section aria-label="Member summary" className="animate-rise grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-card lg:divide-x lg:divide-y-0 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,14rem)]">
        <div className="p-6">
          <div className="flex items-center gap-4">
            <Avatar name={employee.name} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-slate-950">{employee.name}</h1>
                <StatusBadge
                  dot
                  live={statusConfig.live}
                  tone={statusConfig.tone}
                >
                  {statusConfig.label}
                </StatusBadge>
              </div>
              <p className="mt-1 truncate text-sm text-slate-500">{employee.email}</p>
            </div>
          </div>
          <div className="mt-6">
            <p className="text-sm text-slate-500">{employee.startedAt && employee.status !== "off_shift" ? "Shift time" : "Shift"}</p>
            <p className="font-mono text-3xl font-medium tabular-nums text-slate-950">
              {employee.startedAt && employee.status !== "off_shift" ? <SessionTimer startedAt={employee.startedAt} /> : <span className="text-xl text-slate-600">Off Shift</span>}
            </p>
          </div>
        </div>

        <div className="p-6">
          <h2 className="text-sm text-slate-500">Current activity</h2>
          {(employee.status === "working" || employee.status === "idle") && employee.lastWindow ? (
            <div className="mt-3 flex items-start gap-3">
              <AppIcon app={employee.lastApp} size={36} />
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-950">
                  {employee.lastApp || "Web Browser"}
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">{employee.status === "idle" ? "Idle" : "Focused tab"}</span>
                </p>
                <p className="mt-1 truncate text-xs text-slate-500">{employee.lastWindow}</p>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-sm text-slate-600">
              {employee.status === "on_break"
                ? "On a break"
                : employee.status === "offline"
                  ? employee.live.lastActivityAt
                    ? `Last seen ${formatLastSeen(employee.live.lastActivityAt, now).toLowerCase()}`
                    : "Not reporting activity"
                  : "No activity right now"}
            </p>
          )}
          <dl className="mt-6 grid grid-cols-2 gap-4">
            <div>
              <dt className="text-xs text-slate-500">Working time, past 12 hours</dt>
              <dd className="mt-1 font-mono text-lg tabular-nums text-slate-950">{formatDurationHHMMSS(appUsage.activeSeconds)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Inactive time</dt>
              <dd className="mt-1 font-mono text-lg tabular-nums text-slate-950">{formatDurationHHMMSS(appUsage.idleSeconds)}</dd>
            </div>
          </dl>
        </div>

        <div className="flex items-center gap-4 p-6 lg:flex-col lg:justify-center">
          <div className="relative size-28 shrink-0">
            <svg viewBox="0 0 120 120" aria-hidden="true" className="size-full -rotate-90">
              <circle cx="60" cy="60" r="52" fill="none" strokeWidth="8" className="stroke-slate-200" />
              <circle cx="60" cy="60" r="52" fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray={2 * Math.PI * 52} strokeDashoffset={2 * Math.PI * 52 * (1 - productivityScore / 100)} className="stroke-emerald-400" />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-2xl font-semibold tabular-nums text-slate-950">{productivityScore}%</span>
          </div>
          <p className="text-sm text-slate-500 lg:text-center">Productivity</p>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div style={{ "--i": 2 } as React.CSSProperties} className="animate-rise space-y-4 rounded-lg border border-slate-200 bg-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-4">
          <div>
            <h3 className="text-sm font-medium text-slate-900">
              Apps and websites
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              App and website time
            </p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-muted text-slate-600 self-start sm:self-auto">
            {appUsage.entries.length} {appUsage.entries.length === 1 ? "app" : "apps"}
          </span>
        </div>

        {appUsage.entries.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            <Monitor className="w-8 h-8 opacity-30 mx-auto mb-2" />
            <p className="text-sm font-semibold">
              No application activity recorded yet.
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Activity will appear here as the team member works.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Apps and websites table">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 border-b">
                <tr>
                  <th className="text-left font-semibold text-muted-foreground py-3 px-4">
                    Domain / App Name
                  </th>
                  <th className="text-left font-semibold text-muted-foreground py-3 px-4">
                    Category
                  </th>
                  <th className="text-left font-semibold text-muted-foreground py-3 px-4">
                    Productivity tag
                  </th>
                  <th className="text-right font-semibold text-muted-foreground py-3 px-4">
                    Activity Level %
                  </th>
                  <th className="text-right font-semibold text-muted-foreground py-3 px-4">
                    Inactive %
                  </th>
                  <th className="text-right font-semibold text-muted-foreground py-3 px-4">
                    Total Duration (HH:MM:SS)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {appUsage.entries.map((entry) => {
                  const pStyle = PRODUCTIVITY_STYLES[entry.productivity];

                  return (
                    <tr
                      key={entry.app}
                      className="hover:bg-muted/20 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <AppIcon app={entry.app} size={32} />
                          <div className="min-w-0">
                            <p className="max-w-55 truncate text-sm font-semibold text-foreground">
                              {entry.app}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-muted-foreground font-medium">
                        {entry.category}
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block text-xs font-semibold px-2.5 py-0.5 rounded-full ${pStyle.bg} ${pStyle.text}`}
                        >
                          {pStyle.label}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-16 bg-muted rounded-full h-1.5 hidden sm:block overflow-hidden">
                            <div
                              className="rounded-full h-1.5"
                              style={{
                                width: `${entry.activityPct}%`,
                                backgroundColor: pStyle.bar,
                              }}
                            />
                          </div>
                          <span className="font-mono font-semibold text-foreground">
                            {entry.activityPct}%
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono text-muted-foreground">
                        {entry.inactivePct}%
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-foreground text-sm">
                        {formatDurationHHMMSS(entry.seconds)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-4 rounded-lg border border-slate-200 bg-card p-5 sm:p-6">
        <div className="flex items-center justify-between border-b pb-4">
          <div>
            <h3 className="text-sm font-medium text-slate-900">
              Recent activity
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              App and window activity
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-500/10 px-2.5 py-1 rounded-full font-medium">
            <span className="relative size-1.5 rounded-full bg-emerald-500 text-emerald-500 live-dot" />
            Live
          </div>
        </div>

        {!current && history.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            <Sparkles className="w-8 h-8 opacity-30 mx-auto mb-2" />
            <p className="text-sm font-semibold">No activity yet.</p>
          </div>
        ) : (
          <ol
            className="max-h-[34rem] overflow-y-auto" tabIndex={0} aria-label="Recent activity"
          >
            {current && (
              <li
                data-testid="current-tab"
                className="mb-2 flex items-start gap-3 rounded-lg border border-lime-300 bg-lime-50 p-3"
              >
                <AppIcon app={current.appName} size={32} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-lime-800">
                    <span aria-hidden="true" className="relative size-1.5 rounded-full bg-lime-600 live-dot" />
                    {employee.status === "idle" ? "Current tab · Idle" : "Currently working"}
                  </p>
                  <p className="mt-1 truncate text-sm font-medium text-slate-950">{current.appName || "Web Browser"}</p>
                  <p className="truncate text-xs text-slate-600">{current.windowTitle || "Active browser tab"}</p>
                </div>
                <p className="shrink-0 text-xs text-slate-600">{formatLastSeen(current.recordedAt, now)}</p>
              </li>
            )}
            {history.slice(0, 30).map((event) => {
              const eventDate = new Date(event.recordedAt);
              const formattedTime = mounted
                ? eventDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
                : "";

              const isActive = event.eventType === "active_tick";
              const isBreak = event.eventType.includes("break");
              const label = isActive ? "Active" : isBreak ? "Break" : "Idle";

              return (
                <li
                  key={event.id}
                  className="relative flex gap-3 py-2.5 pl-6 before:absolute before:left-[5px] before:top-0 before:bottom-0 before:w-px before:bg-slate-200 first:before:top-5 last:before:bottom-auto last:before:h-5"
                >
                  <span aria-hidden="true" className={`absolute left-0 top-[1.15rem] size-[11px] rounded-full ring-4 ring-card ${isActive ? "bg-emerald-500" : isBreak ? "bg-amber-500" : "bg-slate-400"}`} />
                  <AppIcon app={event.appName} size={28} className="mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {event.appName || "Web Browser"}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {event.windowTitle || "Active browser tab"}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-xs tabular-nums text-foreground">{formattedTime}</p>
                    <p className={`text-xs font-medium ${isActive ? "text-emerald-700" : isBreak ? "text-amber-700" : "text-muted-foreground"}`}>{label}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      </div>
    </div>
  );
}
