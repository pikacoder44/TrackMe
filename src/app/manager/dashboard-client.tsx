"use client";

import Link from "next/link";
import { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import { useLiveRefresh } from "@/components/dashboard/use-live-refresh";
import {
  CheckCircle2,
  ChevronRight,
  Search,
  UserPlus,
} from "lucide-react";
import { formatDurationHHMMSS } from "@/lib/telemetry";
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
    text: "text-emerald-700",
    bar: "#10b981",
  },
  Neutral: {
    label: "Neutral",
    bg: "bg-slate-100",
    text: "text-slate-600",
    bar: "#8b5cf6",
  },
  "Non-productive": {
    label: "Non-productive",
    bg: "bg-rose-500/15",
    text: "text-rose-700",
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

// Wall clock for this page. The server has no matching "now", so it renders 0 and the
// browser fills in the real time right after hydration (no server/client mismatch).
let clockMs = 0;
function subscribeClock(onChange: () => void) {
  clockMs = Date.now();
  const id = setInterval(() => {
    clockMs = Date.now();
    onChange();
  }, 30_000);
  return () => clearInterval(id);
}
const getClock = () => clockMs;
const getServerClock = () => 0;

function formatHours(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

const STATUS_ORDER = { active: 0, paused: 1, offline: 2 } as const;

export function TeamDashboardClient({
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
  const now = useSyncExternalStore(subscribeClock, getClock, getServerClock);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "paused" | "offline"
  >("all");

  useLiveRefresh(organizationId, "dashboard");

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
        employee.startedAt && now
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
    { key: "offline", label: "Offline", count: teamMetrics.offlineCount, bar: "bg-slate-300" },
  ];

  const filters = [
    { key: "all", label: "All", count: employeeStatuses.length },
    { key: "active", label: "Working", count: teamMetrics.activeCount },
    { key: "paused", label: "On break", count: teamMetrics.breakCount },
    { key: "offline", label: "Offline", count: teamMetrics.offlineCount },
  ] as const;

  return (
    <div className="space-y-6">
      <section
        aria-label="Team right now"
        className="rail animate-rise grid gap-px overflow-hidden rounded-2xl border border-slate-200 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_minmax(0,16rem)]"
      >
        <div className="flex flex-col justify-between gap-6 p-6">
          <div>
            <p className="min-h-5 text-sm text-slate-500">
              {now ? new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" }).format(new Date(now)) : ""}
            </p>
            <p className="mt-4 flex items-baseline gap-2">
              <span className="text-6xl font-semibold tabular-nums tracking-tight text-slate-950">
                {teamMetrics.activeCount}
              </span>
              <span className="text-base text-slate-500">working now</span>
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {teamMetrics.breakCount} on break, {teamMetrics.offlineCount} offline, {teamMetrics.totalEmployees} in team
            </p>
          </div>
          <div>
            <p className="text-sm text-slate-500">Hours today</p>
            <p className={`text-2xl font-semibold tabular-nums text-slate-950 ${now ? "" : "invisible"}`}>{formatHours(teamMetrics.todaySeconds)}</p>
            <Link href="/manager/analytics" className="mt-1 inline-flex items-center gap-1 text-sm text-indigo-300 hover:underline">
              Open activity <ChevronRight aria-hidden="true" className="size-3.5" />
            </Link>
          </div>
        </div>

        <div className="p-6 lg:border-x lg:border-slate-200">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-900">On the floor</h2>
            <span className="text-xs tabular-nums text-slate-500">
              {Math.round((teamMetrics.activeCount / total) * 100)}% working
            </span>
          </div>
          {employeeStatuses.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No one has joined this team yet</p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-3">
              {(["active", "paused", "offline"] as const).map((key) => {
                const people = employeeStatuses.filter((e) => e.status === key);
                const meta = {
                  active: { label: "Working", dot: "bg-emerald-400", ring: "ring-emerald-400/70" },
                  paused: { label: "On break", dot: "bg-amber-400", ring: "ring-amber-400/70" },
                  offline: { label: "Offline", dot: "bg-slate-400", ring: "ring-slate-300/30" },
                }[key];
                return (
                  <div key={key}>
                    <p className="mb-2.5 flex items-center gap-2 text-xs text-slate-500">
                      <span aria-hidden="true" className={`size-2 rounded-full ${meta.dot}`} />
                      {meta.label}
                      <span className="tabular-nums text-slate-400">{people.length}</span>
                    </p>
                    <ul className="flex flex-wrap gap-x-3 gap-y-4">
                      {people.length === 0 && <li className="text-xs text-slate-400">None</li>}
                      {people.map((emp) => (
                        <li key={emp.userId}>
                          <Link
                            href={`/manager/members/${emp.userId}`}
                            title={`${emp.name}${emp.lastApp && key === "active" ? ", " + emp.lastApp : ""}`}
                            aria-label={`${emp.name}, ${meta.label.toLowerCase()}`}
                            className={`block rounded-full ring-2 ring-offset-2 ring-offset-[var(--rail-bg)] transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-indigo-300 ${meta.ring}`}
                          >
                            <Avatar name={emp.name} size="md" />
                          </Link>
                          <p className="mt-2 max-w-12 truncate text-center text-xs text-slate-500">{emp.name.split(" ")[0]}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-6">
          <h2 className="mb-4 text-sm font-medium text-slate-900">Needs attention</h2>
          {attentionCount === 0 ? (
            <p className="flex items-center gap-2 text-sm text-slate-500">
              <CheckCircle2 aria-hidden="true" className="size-4 text-emerald-400" />
              You are all caught up
            </p>
          ) : (
            <ul className="space-y-2">
              {pendingRequestCount > 0 && (
                <li>
                  <a href="#approvals" className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-100/50 px-3 py-2.5 text-sm text-slate-900 transition-colors hover:bg-slate-100">
                    <span>
                      {pendingRequestCount} join {pendingRequestCount === 1 ? "request" : "requests"}
                    </span>
                    <ChevronRight aria-hidden="true" className="size-4 text-slate-400" />
                  </a>
                </li>
              )}
              {!reportUploaded && (
                <li>
                  <a href="#report" className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-100/50 px-3 py-2.5 text-sm text-slate-900 transition-colors hover:bg-slate-100">
                    <span>Daily report is due</span>
                    <ChevronRight aria-hidden="true" className="size-4 text-slate-400" />
                  </a>
                </li>
              )}
            </ul>
          )}
        </div>
      </section>

      <div className="grid items-start gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <Panel
            id="team-members"
            index={5}
            flush
            title="Team members"
          >
            {teamMetrics.totalEmployees > 0 && (
              <div
                role="img"
                aria-label={segments
                  .map((segment) => `${segment.count} ${segment.label.toLowerCase()}`)
                  .join(", ")}
                className="flex h-1.5 overflow-hidden bg-slate-100 "
              >
                {segments.map((segment) => (
                  <div
                    key={segment.key}
                    className={`${segment.bar} h-full`}
                    style={{ width: `${(segment.count / total) * 100}%` }}
                  />
                ))}
              </div>
            )}

            <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 ">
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
                        ? "bg-primary text-primary-foreground"
                        : "text-slate-600 hover:bg-slate-100 "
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
                  className="h-8 w-full rounded-lg border border-slate-200 bg-card pr-3 pl-8 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 "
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
                      className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                    >
                      Invite member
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
                  className="hidden grid-cols-[minmax(0,1.4fr)_8rem_minmax(0,1fr)_6rem_1rem] gap-4 border-b border-slate-100 bg-slate-50/70 px-5 py-2 text-xs font-medium text-slate-500 md:grid "
                >
                  <span>Member</span>
                  <span>Status</span>
                  <span>Now using</span>
                  <span className="text-right">Shift</span>
                  <span />
                </div>
                <ul className="divide-y divide-slate-100 ">
                  {filteredEmployees.map((emp) => (
                    <li key={emp.userId}>
                      <Link
                        id={`employee-card-${emp.userId}`}
                        href={`/manager/members/${emp.userId}`}
                        className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 sm:px-5 md:grid-cols-[minmax(0,1.4fr)_8rem_minmax(0,1fr)_6rem_1rem] "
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
          <div className="grid min-w-0 items-start gap-6 md:grid-cols-2 2xl:grid-cols-1">
            {aside}
          </div>
        )}
      </div>
    </div>
  );
}
