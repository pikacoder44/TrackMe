"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { deriveLiveStatus, splitCurrentActivity, type LiveStatus } from "@/lib/live-status";
import { StatusBadge } from "@/components/ui/status-badge";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { Monitor } from "lucide-react";
import { RemoveMemberButton } from "../remove-member-button";

interface EmployeeDetailClientProps {
  employee: EmployeeStatus;
  asOf: string;
  freshSeconds: number;
  rawEvents: ManagerActivityEvent[];
  organizationId: string;
  organizationName: string;
  /** Work records, below the live activity. */
  children?: ReactNode;
}

// Amber and emerald re-point themselves in the dark theme; orange needs a dark variant.
const STATUS_TEXT: Record<LiveStatus, string> = {
  working: "text-emerald-700",
  idle: "text-amber-700",
  on_break: "text-orange-600 dark:text-orange-400",
  offline: "text-slate-600",
  off_shift: "text-slate-600",
};

/**
 * Horizontal scroll area for the table. A soft fade on the right edge shows while more
 * columns are hidden, and goes away at the end or when everything fits. It never
 * intercepts touches or covers content for good.
 */
function ScrollRegion({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    el.addEventListener("scroll", check, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", check);
      observer?.disconnect();
    };
  }, []);
  return (
    <div className="relative">
      <div ref={ref} className="overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
        {children}
      </div>
      {more && (
        <div
          aria-hidden="true"
          data-testid="scroll-hint"
          className="pointer-events-none absolute inset-y-0 right-0 w-12 rounded-r-xl"
          style={{ background: "linear-gradient(to left, color-mix(in oklch, var(--card) 95%, transparent), transparent)" }}
        />
      )}
    </div>
  );
}

export function EmployeeDetailClient({
  employee: serverEmployee,
  asOf,
  freshSeconds,
  rawEvents,
  organizationId,
  organizationName,
  children,
}: EmployeeDetailClientProps) {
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
  const { current } = useMemo(
    () => splitCurrentActivity(employeeEvents, employee.status, now, freshSeconds * 1000),
    [employeeEvents, employee.status, now, freshSeconds],
  );

  // Rows are ordered by each app's newest tick (real timestamps). The app the member is
  // using right now (Working or Idle, fresh tick) is always first and highlighted.
  const activeApp = current ? current.appName || "Web Browser" : null;
  const appUsage = useMemo(() => {
    const result = aggregateEventsToAppUsage(
      employeeEvents.map((e) => {
        const at = Date.parse(e.recordedAt);
        return {
          app_name: e.appName,
          event_type: e.eventType,
          // A tick stamped in the future is not trusted for ordering.
          recorded_at: Number.isFinite(at) && at <= now + 60_000 ? e.recordedAt : null,
        };
      }),
      15,
      { sortBy: "recent" },
    );
    if (activeApp) {
      result.entries.sort((x, y) => Number(y.app === activeApp) - Number(x.app === activeApp));
    }
    return result;
  }, [employeeEvents, activeApp, now]);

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
            { label: "Team", href: "/manager/members" },
            { label: employee.name },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden text-sm text-slate-500 md:inline">
            {organizationName}
          </span>
          {employee.role === "member" && (
            <RemoveMemberButton organizationId={organizationId} userId={employee.userId} name={employee.name} />
          )}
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

        <div className="p-6 text-center">
          <h2 className="text-xl font-bold tracking-tight text-slate-950">Current activity</h2>
          <p data-testid="current-status" className={`mt-3 text-3xl font-bold tracking-tight ${STATUS_TEXT[employee.status]}`}>
            {statusConfig.label}
          </p>
          {employee.status === "offline" && (
            <p className="mt-1 text-sm text-slate-600">
              {employee.live.lastActivityAt
                ? `Last seen ${formatLastSeen(employee.live.lastActivityAt, now).toLowerCase()}`
                : "Not reporting activity"}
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
        aria-label="Time by app"
        data-testid="activity-card"
        style={{ "--i": 2 } as React.CSSProperties}
        className="glass-card animate-rise isolate p-5 sm:p-6"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-4">
          <h2 className="text-sm font-semibold text-slate-900">Time by app</h2>
          <span className="rounded-full border border-slate-200/70 bg-white/60 dark:bg-white/10 px-2.5 py-1 text-xs font-semibold text-slate-600">
            {appUsage.entries.length} {appUsage.entries.length === 1 ? "app" : "apps"}
          </span>
        </div>

        {appUsage.entries.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            <Monitor className="mx-auto mb-2 h-8 w-8 opacity-30" />
            <p className="text-sm font-semibold">No application activity recorded yet.</p>
            <p className="mt-1 text-xs text-muted-foreground">Activity will appear here as the team member works.</p>
          </div>
        ) : (
          <ScrollRegion label="Time by app table">
            <table className="w-full min-w-[36rem] border-separate border-spacing-y-1.5 text-xs">
              <thead>
                <tr>
                  <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-muted-foreground">
                    Domain / App Name
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-muted-foreground">
                    Category
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-muted-foreground">
                    Productivity tag
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-semibold text-muted-foreground">
                    Activity Level %
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-semibold text-muted-foreground">
                    Inactive %
                  </th>
                  <th className="px-3 py-2 text-right font-semibold leading-tight text-muted-foreground">
                    Total Duration (HH:MM:SS)
                  </th>
                </tr>
              </thead>
              <tbody>
                {appUsage.entries.map((entry) => {
                  const pStyle = PRODUCTIVITY_STYLES[entry.productivity];

                  return (
                    <tr
                      key={entry.app}
                      data-current={entry.app === activeApp ? "true" : undefined}
                      className={`glass-trow ${entry.app === activeApp ? "glass-trow-current" : ""}`}
                    >
                      <td className="whitespace-nowrap px-3 py-3">
                        <div className="flex items-center gap-3">
                          <AppIcon app={entry.app} size={32} />
                          <div className="min-w-0">
                            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                              <span className="max-w-55 truncate">{entry.app}</span>
                              {entry.app === activeApp && (
                                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-accent-foreground">
                                  <span aria-hidden="true" className="relative size-1.5 rounded-full bg-lime-500 text-lime-500 live-dot" />
                                  {employee.status === "idle" ? "Idle" : "Live"}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-3 py-3 text-muted-foreground font-medium">
                        {entry.category}
                      </td>

                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={`inline-block text-xs font-semibold px-2.5 py-0.5 rounded-full ${pStyle.bg} ${pStyle.text}`}
                        >
                          {pStyle.label}
                        </span>
                      </td>

                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-12 bg-muted rounded-full h-1.5 hidden sm:block overflow-hidden">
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

                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-muted-foreground">
                        {entry.inactivePct}%
                      </td>

                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono font-semibold text-foreground text-sm">
                        {formatDurationHHMMSS(entry.seconds)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>
      {children}
    </div>
  );
}
