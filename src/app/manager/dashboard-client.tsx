"use client";

import Link from "next/link";
import { useState, useEffect, useMemo } from "react";
import { useLiveRefresh } from "@/components/dashboard/use-live-refresh";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coffee,
  Search,
  UserPlus,
} from "lucide-react";
import { formatDurationHHMMSS } from "@/lib/telemetry";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Avatar } from "@/components/ui/avatar";
import { AppIcon } from "@/components/ui/app-icon";
import { Panel } from "@/components/ui/panel";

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
  /** Right column: join requests and the daily report. */
  aside?: React.ReactNode;
  /** Full-width section under the roster: the activity chart. */
  below?: React.ReactNode;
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
  aside,
  below,
}: TeamDashboardClientProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "paused" | "offline"
  >("all");

  useLiveRefresh(organizationId, "dashboard");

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

  const filters = [
    { key: "all", label: "All", count: employeeStatuses.length },
    { key: "active", label: "Working", count: teamMetrics.activeCount },
    { key: "paused", label: "On break", count: teamMetrics.breakCount },
    { key: "offline", label: "Offline", count: teamMetrics.offlineCount },
  ] as const;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team overview"
        description={`${organizationName} · ${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date(now))}`}
      />

      <section
        aria-label="Team summary"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <StatCard
          index={1}
          icon={Activity}
          href="#team-members"
          label="Working now"
          value={
            <>
              {teamMetrics.activeCount}
              <span className="ml-1 text-base font-normal text-slate-500">
                / {teamMetrics.totalEmployees}
              </span>
            </>
          }
          hint={`${teamMetrics.offlineCount} offline`}
        />
        <StatCard
          index={2}
          icon={Coffee}
          href="#team-members"
          label="On break"
          value={teamMetrics.breakCount}
          hint={teamMetrics.breakCount > 0 ? "Back soon" : "Nobody on break"}
        />
        <StatCard
          index={3}
          icon={Clock}
          href="/manager/analytics"
          label="Hours today"
          value={formatHours(teamMetrics.todaySeconds)}
          hint="Finished and current shifts"
        />
        <StatCard
          index={4}
          icon={attentionCount > 0 ? AlertCircle : CheckCircle2}
          tone={attentionCount > 0 ? "warning" : "neutral"}
          label="Needs attention"
          value={attentionCount}
          hint={
            attentionCount === 0 ? (
              "You're all caught up"
            ) : (
              <span className="flex flex-wrap gap-x-3">
                {pendingRequestCount > 0 && (
                  <a href="#approvals" className="relative z-10 font-medium text-indigo-600 hover:underline">
                    {pendingRequestCount} join{" "}
                    {pendingRequestCount === 1 ? "request" : "requests"}
                  </a>
                )}
                {!reportUploaded && (
                  <a href="#report" className="relative z-10 font-medium text-indigo-600 hover:underline">
                    Report due
                  </a>
                )}
              </span>
            )
          }
        />
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <Panel
            id="team-members"
            index={5}
            flush
            title="Team members"
            description="Select a member to see their activity."
            action={
              teamMetrics.totalEmployees > 0 ? (
                <span className="text-xs tabular-nums text-slate-500">
                  {Math.round((teamMetrics.activeCount / total) * 100)}% working
                </span>
              ) : undefined
            }
          >
            {teamMetrics.totalEmployees > 0 && (
              <div
                role="img"
                aria-label={segments
                  .map((segment) => `${segment.count} ${segment.label.toLowerCase()}`)
                  .join(", ")}
                className="flex h-1.5 overflow-hidden bg-slate-100 dark:bg-slate-800"
              >
                {segments.map((segment) => (
                  <div
                    key={segment.key}
                    className={`${segment.bar} h-full transition-[width] duration-700 ease-out`}
                    style={{ width: `${(segment.count / total) * 100}%` }}
                  />
                ))}
              </div>
            )}

            <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-slate-800">
              <div
                role="group"
                aria-label="Filter by status"
                className="-mx-1 flex gap-1 overflow-x-auto px-1"
              >
                {filters.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={statusFilter === item.key}
                    onClick={() => setStatusFilter(item.key)}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      statusFilter === item.key
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                        : "text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {item.label}
                    <span
                      className={`text-xs tabular-nums ${statusFilter === item.key ? "opacity-70" : "text-slate-500"}`}
                    >
                      {item.count}
                    </span>
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:max-w-56">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="search"
                  aria-label="Search team members"
                  placeholder="Search team members"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white pr-3 pl-8 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700"
                />
              </div>
            </div>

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
              <>
                <div
                  aria-hidden="true"
                  className="hidden grid-cols-[minmax(0,1.4fr)_8rem_minmax(0,1fr)_6rem_1rem] gap-4 border-b border-slate-100 bg-slate-50/70 px-5 py-2 text-xs font-medium text-slate-500 md:grid dark:border-slate-800 dark:bg-slate-900"
                >
                  <span>Member</span>
                  <span>Status</span>
                  <span>Now using</span>
                  <span className="text-right">Shift</span>
                  <span />
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredEmployees.map((emp) => (
                    <li key={emp.userId}>
                      <Link
                        id={`employee-card-${emp.userId}`}
                        href={`/manager/members/${emp.userId}`}
                        className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 sm:px-5 md:grid-cols-[minmax(0,1.4fr)_8rem_minmax(0,1fr)_6rem_1rem] dark:hover:bg-slate-800/50"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={emp.name} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-900">
                              {emp.name}
                            </p>
                            <p className="truncate text-xs text-slate-500">
                              {emp.email}
                            </p>
                          </div>
                        </div>
                        <div className="justify-self-end md:justify-self-start">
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
                        </div>
                        <p className="col-span-1 flex min-w-0 items-center gap-1.5 pl-11 text-xs text-slate-500 md:pl-0 md:text-sm">
                          {emp.status === "active" && emp.lastApp ? (
                            <>
                              <AppIcon app={emp.lastApp} size={16} />
                              <span className="truncate">{emp.lastApp}</span>
                            </>
                          ) : (
                            <span className="text-slate-400">–</span>
                          )}
                        </p>
                        <p className="justify-self-end font-mono text-sm tabular-nums text-slate-600">
                          {emp.status !== "offline" && emp.startedAt ? (
                            <SessionTimer startedAt={emp.startedAt} />
                          ) : (
                            <span className="text-slate-300">–</span>
                          )}
                        </p>
                        <ChevronRight
                          aria-hidden="true"
                          className="hidden size-4 text-slate-300 group-hover:text-slate-500 md:block"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>
          {below}
        </div>
        {aside && (
          <div className="grid min-w-0 items-start gap-6 md:grid-cols-2 xl:grid-cols-1">
            {aside}
          </div>
        )}
      </div>
    </div>
  );
}
