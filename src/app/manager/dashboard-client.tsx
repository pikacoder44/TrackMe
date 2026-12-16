"use client";

import Link from "next/link";
import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { formatDurationHHMMSS } from "@/lib/telemetry";

export interface ManagerActivityEvent {
  id: string;
  userId: string;
  sessionId: string | null;
  eventType: string;
  windowTitle: string | null;
  appName: string | null;
  recordedAt: string;
}

export interface EmployeeStatus {
  userId: string;
  name: string;
  email: string;
  role: string;
  status: "active" | "paused" | "offline";
  sessionId: string | null;
  startedAt: string | null;
  lastWindow: string | null;
  lastApp: string | null;
}

interface TeamDashboardClientProps {
  organizationName: string;
  organizationId: string;
  employeeStatuses: EmployeeStatus[];
  rawEvents: ManagerActivityEvent[];
  currentUserRole: string;
}

export const APP_ICONS: Record<string, string> = {
  "Visual Studio Code": "💙",
  "VS Code": "💙",
  Discord: "🎮",
  ChatGPT: "🤖",
  Claude: "🔮",
  "Google Chrome": "🌐",
  Chrome: "🌐",
  Firefox: "🦊",
  Slack: "💬",
  Figma: "🎨",
  Notion: "📝",
  Terminal: "⬛",
  Spotify: "🎵",
  YouTube: "📺",
  GitHub: "🐙",
  "GitHub Desktop": "🐙",
  Gmail: "📧",
  "Google Meet": "📹",
  Zoom: "📹",
  Linear: "📐",
  Jira: "🔷",
  Reddit: "🤖",
  "X / Twitter": "🐦",
  Twitter: "🐦",
  Default: "🖥️",
};

export function getAppIcon(app: string) {
  return APP_ICONS[app] ?? APP_ICONS.Default;
}

export const STATUS_CONFIG = {
  active: { label: "Working", bg: "#EDF3EC", text: "#346538", dot: "#22c55e" },
  paused: { label: "On Break", bg: "#FBF3DB", text: "#956400", dot: "#f59e0b" },
  offline: { label: "Offline", bg: "#F3F4F6", text: "#6B7280", dot: "#D1D5DB" },
};

export const PRODUCTIVITY_STYLES: Record<
  "Productive" | "Neutral" | "Non-productive" | "Unset",
  { label: string; bg: string; text: string; bar: string }
> = {
  Productive: {
    label: "Productive",
    bg: "bg-emerald-500/15",
    text: "text-emerald-600",
    bar: "#10b981",
  },
  Neutral: {
    label: "Neutral",
    bg: "bg-violet-500/15",
    text: "text-violet-600",
    bar: "#8b5cf6",
  },
  "Non-productive": {
    label: "Non-productive",
    bg: "bg-rose-500/15",
    text: "text-rose-600",
    bar: "#f43f5e",
  },
  Unset: {
    label: "Not rated",
    bg: "bg-muted",
    text: "text-muted-foreground",
    bar: "#94a3b8",
  },
};

export function SessionTimer({ startedAt }: { startedAt: string }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startMs = new Date(startedAt).getTime();
    const updateElapsed = () => {
      setElapsed(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };

    updateElapsed();
    const interval = setInterval(updateElapsed, 1000);
    return () => clearInterval(interval);
  }, [startedAt]);

  return <span>{formatDurationHHMMSS(elapsed)}</span>;
}

export function TeamDashboardClient({
  organizationName,
  organizationId,
  employeeStatuses,
  rawEvents,
  currentUserRole,
}: TeamDashboardClientProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "paused" | "offline"
  >("all");

  useEffect(() => {
    const supabase = createClient();

    const activityChannel = supabase
      .channel("dashboard:activity_events")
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
      .channel("dashboard:work_sessions")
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
  }, [organizationId, router]);

  void currentUserRole;

  const teamMetrics = useMemo(() => {
    const activeCount = employeeStatuses.filter(
      (e) => e.status === "active",
    ).length;
    const breakCount = employeeStatuses.filter(
      (e) => e.status === "paused",
    ).length;
    const offlineCount = employeeStatuses.filter(
      (e) => e.status === "offline",
    ).length;

    const teamTotalSec = rawEvents.reduce(
      (acc, e) => (e.eventType === "active_tick" ? acc + 15 : acc),
      0,
    );
    const totalHours = (teamTotalSec / 3600).toFixed(1);

    return {
      activeCount,
      breakCount,
      offlineCount,
      totalHours,
      totalEmployees: employeeStatuses.length,
    };
  }, [employeeStatuses, rawEvents]);

  const filteredEmployees = useMemo(() => {
    return employeeStatuses.filter((emp) => {
      const matchesSearch =
        emp.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        emp.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (emp.lastApp &&
          emp.lastApp.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesStatus =
        statusFilter === "all" || emp.status === statusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [employeeStatuses, searchQuery, statusFilter]);

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Team overview
          </h1>
          <p className="mt-1 text-sm text-slate-500">{organizationName}</p>
        </div>
      </header>

      <section aria-label="Team summary" className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6">
          <p className="text-sm font-medium text-slate-500">Working Now</p>
          <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-slate-900">
            {teamMetrics.activeCount}
            <span className="ml-2 text-base font-normal text-slate-400">
              / {teamMetrics.totalEmployees}
            </span>
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6">
          <p className="text-sm font-medium text-slate-500">Hours Today</p>
          <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-slate-900">
            {teamMetrics.totalHours}
            <span className="ml-2 text-base font-normal text-slate-400">
              hrs
            </span>
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6">
          <p className="text-sm font-medium text-slate-500">Team Members</p>
          <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-slate-900">
            {teamMetrics.totalEmployees}
          </p>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Team members</h2>
          <input
            type="search"
            aria-label="Search team members"
            placeholder="Search team members"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 sm:max-w-xs"
          />
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-sm">
          {[
            { key: "all", label: `All (${employeeStatuses.length})` },
            { key: "active", label: `Working (${teamMetrics.activeCount})` },
            { key: "paused", label: `On break (${teamMetrics.breakCount})` },
            { key: "offline", label: `Offline (${teamMetrics.offlineCount})` },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={statusFilter === item.key}
              onClick={() => setStatusFilter(item.key as typeof statusFilter)}
              className={`rounded-lg px-3 py-2 transition-colors ${
                statusFilter === item.key
                  ? "bg-white font-medium text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
          {filteredEmployees.length === 0 ? (
            <p className="px-6 py-10 text-sm text-slate-500">
              No matching members.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {filteredEmployees.map((emp) => {
                const statusClasses =
                  emp.status === "active"
                    ? "bg-emerald-50 text-emerald-700"
                    : emp.status === "paused"
                      ? "bg-slate-100 text-slate-600"
                      : "bg-slate-100 text-slate-600";
                const statusLabel =
                  emp.status === "active"
                    ? "Working"
                    : emp.status === "paused"
                      ? "On break"
                      : "Offline";

                return (
                  <li key={emp.userId}>
                    <Link
                      id={`employee-card-${emp.userId}`}
                      href={`/manager/members/${emp.userId}`}
                      className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-400 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">
                          {emp.name}
                        </p>
                        <p className="mt-0.5 truncate text-sm text-slate-500">
                          {emp.email}
                        </p>
                        {emp.status === "active" && emp.lastApp && (
                          <p className="mt-1 truncate text-xs text-slate-500">
                            Using {emp.lastApp}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-4">
                        {emp.status === "active" && emp.startedAt && (
                          <span className="font-mono text-sm tabular-nums text-slate-600">
                            <SessionTimer startedAt={emp.startedAt} />
                          </span>
                        )}
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-medium ${statusClasses}`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
