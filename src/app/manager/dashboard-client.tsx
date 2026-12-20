"use client";

import Link from "next/link";
import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Search,
  UserPlus,
  Users,
} from "lucide-react";
import { formatDurationHHMMSS } from "@/lib/telemetry";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Avatar } from "@/components/ui/avatar";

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
  rawEvents?: ManagerActivityEvent[];
  currentUserRole: string;
  /** Seconds already worked today in finished shifts. */
  completedTodaySeconds?: number;
  /** Join requests waiting for a decision. */
  pendingRequestCount?: number;
  /** Whether today's team report has been uploaded. */
  reportUploaded?: boolean;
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

function formatHours(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

const STATUS_ORDER = { active: 0, paused: 1, offline: 2 } as const;

export function TeamDashboardClient({
  organizationName,
  organizationId,
  employeeStatuses,
  currentUserRole,
  completedTodaySeconds = 0,
  pendingRequestCount = 0,
  reportUploaded = true,
}: TeamDashboardClientProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());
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

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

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

    const openShiftSeconds = employeeStatuses.reduce(
      (total, employee) =>
        employee.startedAt
          ? total +
            Math.max(0, Math.floor((now - Date.parse(employee.startedAt)) / 1000))
          : total,
      0,
    );

    return {
      activeCount,
      breakCount,
      offlineCount,
      todaySeconds: completedTodaySeconds + openShiftSeconds,
      totalEmployees: employeeStatuses.length,
    };
  }, [employeeStatuses, completedTodaySeconds, now]);

  const filteredEmployees = useMemo(() => {
    const query = searchQuery.toLowerCase();
    return employeeStatuses
      .filter((emp) => {
        const matchesSearch =
          emp.name.toLowerCase().includes(query) ||
          emp.email.toLowerCase().includes(query) ||
          (emp.lastApp && emp.lastApp.toLowerCase().includes(query));

        const matchesStatus =
          statusFilter === "all" || emp.status === statusFilter;

        return matchesSearch && matchesStatus;
      })
      .sort(
        (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          a.name.localeCompare(b.name),
      );
  }, [employeeStatuses, searchQuery, statusFilter]);

  const attentionCount = pendingRequestCount + (reportUploaded ? 0 : 1);
  const total = Math.max(teamMetrics.totalEmployees, 1);
  const segments = [
    { key: "active", label: "Working", count: teamMetrics.activeCount, bar: "bg-emerald-500" },
    { key: "paused", label: "On break", count: teamMetrics.breakCount, bar: "bg-amber-400" },
    { key: "offline", label: "Offline", count: teamMetrics.offlineCount, bar: "bg-slate-300 dark:bg-slate-600" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        title="Team overview"
        description={`${organizationName} · ${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date(now))}`}
        actions={
          <Link
            href="/manager/settings#invites"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700"
          >
            <UserPlus aria-hidden="true" className="size-4" />
            Invite Member
          </Link>
        }
      />

      <section
        aria-label="Team summary"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <StatCard
          index={1}
          icon={Activity}
          tone="success"
          label="Working now"
          value={
            <>
              {teamMetrics.activeCount}
              <span className="ml-1.5 text-base font-normal text-slate-400">
                / {teamMetrics.totalEmployees}
              </span>
            </>
          }
          hint={
            teamMetrics.breakCount > 0
              ? `${teamMetrics.breakCount} on break`
              : "Nobody on break"
          }
        />
        <StatCard
          index={2}
          icon={Clock}
          label="Hours today"
          value={formatHours(teamMetrics.todaySeconds)}
          hint="Finished and current shifts"
        />
        <StatCard
          index={3}
          icon={Users}
          tone="neutral"
          label="Team members"
          value={teamMetrics.totalEmployees}
          hint={`${teamMetrics.offlineCount} offline`}
        />
        <StatCard
          index={4}
          icon={attentionCount > 0 ? AlertCircle : CheckCircle2}
          tone={attentionCount > 0 ? "warning" : "success"}
          label="Needs attention"
          value={attentionCount}
          hint={
            attentionCount === 0 ? (
              "You're all caught up"
            ) : (
              <span className="flex flex-wrap gap-x-3">
                {pendingRequestCount > 0 && (
                  <a href="#approvals" className="font-medium text-indigo-600 hover:underline">
                    {pendingRequestCount} join{" "}
                    {pendingRequestCount === 1 ? "request" : "requests"}
                  </a>
                )}
                {!reportUploaded && (
                  <a href="#report" className="font-medium text-indigo-600 hover:underline">
                    Report due
                  </a>
                )}
              </span>
            )
          }
        />
      </section>

      {teamMetrics.totalEmployees > 0 && (
        <section
          aria-label="Attendance"
          style={{ "--i": 5 } as React.CSSProperties}
          className="animate-rise rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Attendance right now
            </h2>
            <span className="text-xs tabular-nums text-slate-500">
              {Math.round((teamMetrics.activeCount / total) * 100)}% working
            </span>
          </div>
          <div
            role="img"
            aria-label={segments
              .map((segment) => `${segment.count} ${segment.label.toLowerCase()}`)
              .join(", ")}
            className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
          >
            {segments.map((segment) => (
              <div
                key={segment.key}
                className={`${segment.bar} h-full transition-[width] duration-700 ease-out`}
                style={{ width: `${(segment.count / total) * 100}%` }}
              />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
            {segments.map((segment) => (
              <li key={segment.key} className="flex items-center gap-1.5">
                <span className={`size-2 rounded-full ${segment.bar}`} />
                {segment.label}
                <span className="font-medium tabular-nums text-slate-700">
                  {segment.count}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section
        style={{ "--i": 6 } as React.CSSProperties}
        className="animate-rise space-y-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Team members</h2>
          <div className="relative w-full sm:max-w-xs">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              aria-label="Search team members"
              placeholder="Search team members"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-sm dark:bg-slate-800">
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
              className={`rounded-lg px-3 py-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                statusFilter === item.key
                  ? "bg-white font-medium text-slate-900 shadow-sm dark:bg-slate-950"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800">
          {filteredEmployees.length === 0 ? (
            employeeStatuses.length === 0 ? (
              <EmptyState
                icon={UserPlus}
                title="No team members yet"
                description="Create a Team Code and share it so your team can join."
                action={
                  <Link
                    href="/manager/settings#invites"
                    className="inline-flex h-9 items-center rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-500"
                  >
                    Invite Member
                  </Link>
                }
              />
            ) : (
              <EmptyState
                icon={Search}
                title="No matching members"
                description="Try a different name or filter."
              />
            )
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredEmployees.map((emp) => (
                <li key={emp.userId}>
                  <Link
                    id={`employee-card-${emp.userId}`}
                    href={`/manager/members/${emp.userId}`}
                    className="group flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:hover:bg-slate-800/50"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={emp.name} />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">
                          {emp.name}
                        </p>
                        <p className="mt-0.5 truncate text-sm text-slate-500">
                          {emp.status === "active" && emp.lastApp
                            ? `Using ${emp.lastApp}`
                            : emp.email}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-4 pl-13 sm:pl-0">
                      {emp.status !== "offline" && emp.startedAt && (
                        <span className="font-mono text-sm tabular-nums text-slate-600">
                          <SessionTimer startedAt={emp.startedAt} />
                        </span>
                      )}
                      <StatusBadge
                        dot
                        live={emp.status === "active"}
                        tone={
                          emp.status === "active"
                            ? "success"
                            : emp.status === "paused"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {emp.status === "active"
                          ? "Working"
                          : emp.status === "paused"
                            ? "On break"
                            : "Offline"}
                      </StatusBadge>
                      <ChevronRight
                        aria-hidden="true"
                        className="hidden size-4 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-500 sm:block"
                      />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
