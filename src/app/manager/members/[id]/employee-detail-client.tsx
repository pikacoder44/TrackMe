"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { useMounted } from "@/components/dashboard/use-mounted";
import { useMemo, useState } from "react";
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
import { Monitor } from "lucide-react";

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

  // Rows that were not on screen at the previous update get a short arrival fade.
  // The first render animates nothing. (State adjusted during render, not a ref.)
  const allIds = useMemo(() => [...history, ...(current ? [current] : [])].map((e) => e.id), [history, current]);
  const [snapshot, setSnapshot] = useState(() => ({ src: allIds, ids: new Set(allIds), arrived: new Set<string>() }));
  if (snapshot.src !== allIds) {
    setSnapshot({ src: allIds, ids: new Set(allIds), arrived: new Set(allIds.filter((id) => !snapshot.ids.has(id))) });
  }
  const arrived = snapshot.arrived;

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
          {employee.status === "working" || employee.status === "idle" ? (
            <p className="mt-3 text-sm text-slate-600">
              {employee.status === "idle" ? "Idle right now" : "Active right now"}. See Apps and websites below.
            </p>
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

      <section
        aria-label="Apps and websites"
        data-testid="activity-card"
        style={{ "--i": 2 } as React.CSSProperties}
        className="glass-card animate-rise isolate p-5 sm:p-6"
      >
        <div className="flex flex-col justify-between gap-2 border-b border-slate-200/70 pb-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Apps and websites</h2>
            <p className="mt-0.5 text-xs text-slate-500">Current tab, recent activity and time by app</p>
          </div>
          <span className="self-start rounded-full border border-slate-200/70 bg-white/60 px-2.5 py-1 text-xs font-semibold text-slate-600 sm:self-auto">
            {appUsage.entries.length} {appUsage.entries.length === 1 ? "app" : "apps"}
          </span>
        </div>

        {employeeEvents.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            <Monitor className="mx-auto mb-2 h-8 w-8 opacity-30" />
            <p className="text-sm font-semibold">No application activity recorded yet.</p>
            <p className="mt-1 text-xs text-muted-foreground">Activity will appear here as the team member works.</p>
          </div>
        ) : (
          <div className="space-y-5 pt-4">
            {current && (
              <div
                key={current.id}
                data-testid="current-tab"
                className="glass-current animate-rise flex items-start gap-3 p-3.5 sm:items-center sm:p-4"
              >
                <AppIcon app={current.appName} size={40} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-xs font-semibold text-accent-foreground">
                    <span aria-hidden="true" className="relative size-2 rounded-full bg-lime-500 text-lime-500 live-dot" />
                    {employee.status === "idle" ? "Current tab · Idle" : "Currently working"}
                  </p>
                  <p className="mt-1 truncate text-sm font-semibold text-slate-950">{current.appName || "Web Browser"}</p>
                  <p className="truncate text-xs text-slate-600">{current.windowTitle || "Active browser tab"}</p>
                </div>
                <p className="shrink-0 whitespace-nowrap text-xs font-medium text-slate-700">{formatLastSeen(current.recordedAt, now)}</p>
              </div>
            )}

            {history.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-medium text-slate-500">Earlier activity</h3>
                <ol
                  className="max-h-[26rem] space-y-1.5 overflow-y-auto pr-1"
                  tabIndex={0}
                  aria-label="Activity history"
                >
                  {history.map((event) => {
                    const formattedTime = mounted
                      ? new Date(event.recordedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
                      : "";
                    const isActive = event.eventType === "active_tick";
                    const isBreak = event.eventType.includes("break");
                    const label = isActive ? "Active" : isBreak ? "Break" : "Idle";
                    return (
                      <li
                        key={event.id}
                        className={`glass-row flex items-center gap-3 px-3 py-2.5 ${arrived.has(event.id) ? "row-arrive" : ""}`}
                      >
                        <AppIcon app={event.appName} size={28} className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">{event.appName || "Web Browser"}</p>
                          <p className="truncate text-xs text-muted-foreground">{event.windowTitle || "Active browser tab"}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-mono text-xs tabular-nums text-foreground">{formattedTime}</p>
                          <p className={`text-xs font-medium ${isActive ? "text-emerald-700" : isBreak ? "text-amber-700" : "text-muted-foreground"}`}>{label}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            <div>
              <h3 className="mb-2 text-xs font-medium text-slate-500">Time by app</h3>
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
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
