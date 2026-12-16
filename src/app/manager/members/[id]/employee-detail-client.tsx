"use client";

import { useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  aggregateEventsToAppUsage,
  formatDurationHHMMSS,
} from "@/lib/telemetry";
import {
  getAppIcon,
  STATUS_CONFIG,
  PRODUCTIVITY_STYLES,
  SessionTimer,
  type ManagerActivityEvent,
  type EmployeeStatus,
} from "@/app/manager/dashboard-client";
import {
  ArrowLeft,
  Sparkles,
  Coffee,
  Monitor,
  CheckCircle,
} from "lucide-react";

interface EmployeeDetailClientProps {
  employee: EmployeeStatus;
  rawEvents: ManagerActivityEvent[];
  organizationId: string;
  organizationName: string;
}

export function EmployeeDetailClient({
  employee,
  rawEvents,
  organizationId,
  organizationName,
}: EmployeeDetailClientProps) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();

    const activityChannel = supabase
      .channel(`employee:activity_events:${employee.userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "activity_events",
          filter: `organization_id=eq.${organizationId}`,
        },
        () => router.refresh(),
      )
      .subscribe();

    const sessionChannel = supabase
      .channel(`employee:work_sessions:${employee.userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "work_sessions",
          filter: `organization_id=eq.${organizationId}`,
        },
        () => router.refresh(),
      )
      .subscribe();

    return () => {
      supabase.removeChannel(activityChannel);
      supabase.removeChannel(sessionChannel);
    };
  }, [employee.userId, organizationId, router]);

  const employeeEvents = useMemo(() => {
    return rawEvents.filter((e) => e.userId === employee.userId);
  }, [rawEvents, employee.userId]);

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
    <div className="mx-auto max-w-6xl space-y-8 pb-12">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <Link
            href="/manager/members"
            className="inline-flex items-center gap-2 rounded-lg py-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-950"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Team Overview
          </Link>
          <nav className="hidden items-center gap-2 text-sm text-slate-500 sm:flex">
            <span>{organizationName}</span>
            <span>/</span>
            <span>Members</span>
            <span>/</span>
            <span className="font-medium text-slate-900">{employee.name}</span>
          </nav>
        </div>
      </div>

      <div className="space-y-6 rounded-2xl border border-slate-200/80 bg-white p-6 sm:p-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold uppercase text-slate-700">
              {employee.name.slice(0, 2)}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {employee.name}
                </h1>
                <span className="text-xs font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-muted text-muted-foreground">
                  {employee.role === "member" ? "Member" : employee.role}
                </span>
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider px-3 py-1 rounded-full shadow-2xs"
                  style={{
                    background: statusConfig.bg,
                    color: statusConfig.text,
                  }}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${employee.status === "active" ? "animate-pulse" : ""}`}
                    style={{ background: statusConfig.dot }}
                  />
                  {statusConfig.label}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-500">{employee.email}</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            {employee.startedAt && employee.status !== "offline" ? (
              <div className="flex min-w-50 items-center gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-500">
                    Shift time
                  </p>
                  <p className="font-mono text-lg font-semibold tabular-nums text-slate-900">
                    <SessionTimer startedAt={employee.startedAt} />
                  </p>
                </div>
              </div>
            ) : (
              <div className="min-w-50">
                <div>
                  <p className="text-sm font-medium text-slate-500">Shift</p>
                  <p className="text-sm font-medium text-slate-700">Offline</p>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-slate-100 pt-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Current activity
          </h2>
          {employee.status === "active" && employee.lastWindow ? (
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-foreground">
                    {employee.lastApp || "Web Browser"}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                    Focused Tab
                  </span>
                </div>
                <p className="text-xs text-muted-foreground truncate mt-0.5">
                  {employee.lastWindow}
                </p>
              </div>
            </div>
          ) : employee.status === "paused" ? (
            <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
              On break
            </div>
          ) : (
            <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
              No activity yet.
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="p-5 sm:p-6">
          <p className="text-sm font-medium text-slate-500">Working time</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatDurationHHMMSS(appUsage.activeSeconds)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Past 12 hours</p>
        </div>
        <div className="p-5 sm:p-6">
          <p className="text-sm font-medium text-slate-500">Inactive time</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatDurationHHMMSS(appUsage.idleSeconds)}
          </p>
        </div>
        <div className="p-5 sm:p-6">
          <p className="text-sm font-medium text-slate-500">Productivity</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {productivityScore}%
          </p>
        </div>
      </div>

      <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-4">
          <div>
            <h3 className="text-lg font-semibold tracking-tight text-slate-900">
              App &amp; Website Usage Breakdown
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              App and website time
            </p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-muted text-muted-foreground self-start sm:self-auto">
            {appUsage.entries.length} Applications Recorded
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
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 border-b">
                <tr>
                  <th className="text-left font-semibold uppercase tracking-wider text-muted-foreground py-3 px-4">
                    Domain / App Name
                  </th>
                  <th className="text-left font-semibold uppercase tracking-wider text-muted-foreground py-3 px-4">
                    Category
                  </th>
                  <th className="text-left font-semibold uppercase tracking-wider text-muted-foreground py-3 px-4">
                    Productivity Tag
                  </th>
                  <th className="text-right font-semibold uppercase tracking-wider text-muted-foreground py-3 px-4">
                    Activity Level %
                  </th>
                  <th className="text-right font-semibold uppercase tracking-wider text-muted-foreground py-3 px-4">
                    Inactive %
                  </th>
                  <th className="text-right font-semibold uppercase tracking-wider text-muted-foreground py-3 px-4">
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
                          <span
                            className="text-lg leading-none shrink-0"
                            aria-hidden
                          >
                            {getAppIcon(entry.app)}
                          </span>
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
                          className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${pStyle.bg} ${pStyle.text}`}
                        >
                          {pStyle.label}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-16 bg-muted rounded-full h-1.5 hidden sm:block overflow-hidden">
                            <div
                              className="rounded-full h-1.5 transition-all"
                              style={{
                                width: `${entry.activityPct}%`,
                                backgroundColor: pStyle.bar,
                              }}
                            />
                          </div>
                          <span className="font-mono font-bold text-foreground">
                            {entry.activityPct}%
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono text-muted-foreground">
                        {entry.inactivePct}%
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono font-bold text-foreground text-sm">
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

      <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 sm:p-8">
        <div className="flex items-center justify-between border-b pb-4">
          <div>
            <h3 className="text-lg font-semibold tracking-tight text-slate-900">
              Recent Activity
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              App and window activity
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-emerald-600 bg-emerald-500/10 px-2.5 py-1 rounded-full font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Live
          </div>
        </div>

        {employeeEvents.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            <Sparkles className="w-8 h-8 opacity-30 mx-auto mb-2" />
            <p className="text-sm font-semibold">No activity yet.</p>
          </div>
        ) : (
          <div
            data-lenis-prevent
            className="divide-y divide-border/60 max-h-96 overflow-y-auto"
          >
            {employeeEvents.slice(0, 30).map((event) => {
              const eventDate = new Date(event.recordedAt);
              const formattedTime = eventDate.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              });

              const isActive = event.eventType === "active_tick";
              const isBreak = event.eventType.includes("break");

              return (
                <div
                  key={event.id}
                  className="py-3 px-2 flex items-start justify-between gap-4 hover:bg-muted/20 transition-colors rounded-lg"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className="text-lg leading-none shrink-0 pt-0.5"
                      aria-hidden
                    >
                      {getAppIcon(event.appName || "Default")}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-xs text-foreground truncate">
                          {event.appName || "Web Browser"}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-mono">
                          • {formattedTime}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground truncate mt-0.5 max-w-xl">
                        {event.windowTitle || "Active Browser Tab"}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 text-[10px] font-semibold px-2.5 py-0.5 rounded-full flex items-center gap-1 ${
                      isActive
                        ? "bg-emerald-500/10 text-emerald-600"
                        : isBreak
                          ? "bg-amber-500/10 text-amber-600"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {isActive ? (
                      <>
                        <CheckCircle className="w-3 h-3" />
                        Active
                      </>
                    ) : isBreak ? (
                      <>
                        <Coffee className="w-3 h-3" />
                        Break
                      </>
                    ) : (
                      "Idle"
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
