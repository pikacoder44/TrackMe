"use client";

import { useEffect, useState, useTransition } from "react";
import { useScrollLock } from "@/lib/use-scroll-lock";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Download,
  Layers,
  Mail,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  createTeamAction,
  notifyManagerAction,
  assignManagerToTeamAction,
  unassignManagerFromTeamAction,
  approveManagerAction,
  rejectManagerAction,
} from "./actions";

interface TodayReportInfo {
  id: string;
  fileUrl: string;
  fileName: string;
  createdAt: string;
}

interface TeamManagerInfo {
  userId: string;
  fullName: string;
  username: string;
  email: string;
  hasUploadedToday: boolean;
  isNotifiedToday: boolean;
  lastNotifiedAt: string | null;
  reminderCount: number;
}

interface TeamReportInfo extends TodayReportInfo {
  managerId: string;
  managerName: string;
}

interface TeamItem {
  id: string;
  name: string;
  slug: string | null;
  teamCode: string | null;
  color: string;
  createdAt: string;
  managers: TeamManagerInfo[];
  todayReports: TeamReportInfo[];
}

interface CandidateManager {
  id: string;
  username: string;
  fullName: string;
  email: string;
}

/** Pending self-registered managers awaiting Super Admin approval. */
interface PendingManagerInfo {
  id: string;
  fullName: string;
  username: string;
  email: string;
  createdAt: string;
}

interface AdminDashboardClientProps {
  teams: TeamItem[];
  candidateManagers: CandidateManager[];
  pendingManagers?: PendingManagerInfo[];
}

const PRESET_COLORS = [
  { label: "Blue", value: "#3B82F6" },
  { label: "Emerald", value: "#10B981" },
  { label: "Indigo", value: "#6366F1" },
  { label: "Rose", value: "#F43F5E" },
  { label: "Amber", value: "#F59E0B" },
  { label: "Purple", value: "#8B5CF6" },
  { label: "Cyan", value: "#06B6D4" },
  { label: "Orange", value: "#EA580C" },
];

interface TeamRowProps {
  team: TeamItem;
  reminderCounts: Record<string, number>;
  isPending: boolean;
  onAssign: (team: TeamItem) => void;
  onRemind: (manager: TeamManagerInfo, team: TeamItem) => void;
  onUnassign: (team: TeamItem, manager: TeamManagerInfo) => void;
}

function TeamRow({
  team,
  reminderCounts,
  isPending,
  onAssign,
  onRemind,
  onUnassign,
}: TeamRowProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <tr className="align-middle transition-colors hover:bg-slate-50 ">
        <td className="px-5 py-3">
          <div className="flex items-center gap-3">
            <span
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: team.color }}
            />
            <span className="font-semibold text-slate-900 ">
              {team.name}
            </span>
          </div>
        </td>
        <td className="px-5 py-3 text-slate-600 ">
          {team.managers.length > 0 ? (
            <div className="flex items-center gap-2">
              <span className="flex -space-x-2">
                {team.managers.slice(0, 3).map((manager) => (
                  <Avatar
                    key={manager.userId}
                    name={manager.fullName}
                    size="sm"
                    className="ring-2 ring-white "
                  />
                ))}
              </span>
              <span className="truncate">
                {team.managers.length === 1
                  ? team.managers[0].fullName
                  : `${team.managers.length} managers`}
              </span>
            </div>
          ) : (
            <StatusBadge tone="warning">Needs a manager</StatusBadge>
          )}
        </td>
        <td className="px-5 py-3">
          {team.managers.length === 0 ? (
            <span className="text-slate-400">—</span>
          ) : team.managers.every((manager) => manager.hasUploadedToday) ? (
            <StatusBadge tone="success" dot>
              Report in
            </StatusBadge>
          ) : team.managers.some((manager) => manager.hasUploadedToday) ? (
            <StatusBadge tone="warning" dot>
              Partly in
            </StatusBadge>
          ) : (
            <StatusBadge tone="danger" dot>
              Report due
            </StatusBadge>
          )}
        </td>
        <td className="px-5 py-3 text-right">
          <button
            type="button"
            aria-label={`${isOpen ? "Collapse" : "Expand"} ${team.name}`}
            aria-expanded={isOpen}
            title={`${isOpen ? "Collapse" : "Expand"} ${team.name}`}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:text-indigo-300"
            onClick={() => setIsOpen((open) => !open)}
          >
            <ChevronDown
              aria-hidden="true"
              className={`size-4 transition-transform duration-200 ease-out ${isOpen ? "rotate-180" : ""}`}
            />
          </button>
        </td>
      </tr>
      <tr>
        <td colSpan={4} className="p-0">
          <div
            aria-hidden={!isOpen}
            className={`grid overflow-hidden transition-[grid-template-rows] duration-200 ease-out ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
          >
            <div className="min-h-0 overflow-hidden" inert={!isOpen}>
              <div className="space-y-5 border-t border-slate-200 bg-slate-50 px-5 py-4 text-slate-900 sm:px-6">
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="font-semibold">Managers</h3>
                    <Button
                      type="button"
                      size="sm"
                      className="h-9 rounded-lg px-4"
                      onClick={() => onAssign(team)}
                    >
                      Assign manager
                    </Button>
                  </div>
                  {team.managers.length > 0 ? (
                    <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-card ">
                      {team.managers.map((manager) => {
                        const report = team.todayReports.find(
                          (item) => item.managerId === manager.userId,
                        );
                        const reminderCount =
                          reminderCounts[manager.userId] ??
                          manager.reminderCount;
                        const reminderLimitReached = reminderCount >= 3;

                        return (
                          <li
                            key={manager.userId}
                            className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold">
                                {manager.fullName}
                              </p>
                              <p className="truncate text-sm text-slate-500 ">
                                {manager.email}
                              </p>
                              <p className="mt-1 text-xs text-slate-500 ">
                                {manager.hasUploadedToday
                                  ? "Report submitted today"
                                  : "No report submitted today"}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-wrap gap-2">
                              {report ? (
                                <a
                                  href={report.fileUrl}
                                  download={report.fileName}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 "
                                >
                                  <Download
                                    aria-hidden="true"
                                    className="size-4"
                                  />
                                  Download report
                                </a>
                              ) : !manager.hasUploadedToday ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-9 rounded-lg px-3"
                                  disabled={isPending || reminderLimitReached}
                                  onClick={() => onRemind(manager, team)}
                                >
                                  {reminderLimitReached
                                    ? "Reminded (3/3)"
                                    : reminderCount > 0
                                      ? `Remind (${reminderCount}/3)`
                                      : "Remind"}
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-9 rounded-lg border-rose-200 text-rose-700 transition-colors hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/50"
                                disabled={isPending}
                                onClick={() => onUnassign(team, manager)}
                              >
                                Remove
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="rounded-lg border border-slate-200 bg-card px-4 py-4 text-sm text-slate-500 ">
                      No managers assigned.
                    </p>
                  )}
                </section>
              </div>
            </div>
          </div>
        </td>
      </tr>
    </>
  );
}

export function AdminDashboardClient({
  teams,
  candidateManagers,
  pendingManagers = [],
}: AdminDashboardClientProps) {
  const [localReminderCounts, setLocalReminderCounts] = useState<
    Record<string, number>
  >({});

  const [showNewTeamModal, setShowNewTeamModal] = useState(false);
  const [assigningTeam, setAssigningTeam] = useState<TeamItem | null>(null);
  const [assignManagerInput, setAssignManagerInput] = useState("");
  const [selectedColor, setSelectedColor] = useState<string>(
    PRESET_COLORS[0].value,
  );
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  useScrollLock(showNewTeamModal || assigningTeam !== null);

  useEffect(() => {
    if (!showNewTeamModal && !assigningTeam) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setShowNewTeamModal(false);
      setAssigningTeam(null);
      setAssignManagerInput("");
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showNewTeamModal, assigningTeam]);

  const assignedManagers = new Map(
    teams.flatMap((team) =>
      team.managers.map((manager) => [manager.userId, manager] as const),
    ),
  );
  const reportsIn = teams.reduce(
    (total, team) =>
      total + team.managers.filter((manager) => manager.hasUploadedToday).length,
    0,
  );
  const reportsExpected = teams.reduce(
    (total, team) => total + team.managers.length,
    0,
  );
  const teamsWithoutManager = teams.filter(
    (team) => team.managers.length === 0,
  ).length;

  const handleCreateTeamSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setMessage(null);
    const form = e.currentTarget;
    const formData = new FormData(form);
    formData.set("teamColor", selectedColor);

    startTransition(async () => {
      const res = await createTeamAction(formData);
      if (res.error) {
        setMessage({
          type: "error",
          text: "Could not create the team. Please try again.",
        });
      } else {
        setMessage({
          type: "success",
          text: "Team created.",
        });
        setShowNewTeamModal(false);
        form.reset();
      }
    });
  };

  const handleNotifyManager = (
    managerId: string,
    orgId: string,
    managerName: string,
    currentReminderCount: number,
  ) => {
    setMessage(null);
    startTransition(async () => {
      const res = await notifyManagerAction(managerId, orgId);
      if (res.error) {
        setMessage({
          type: "error",
          text: "Could not send the reminder. Please try again.",
        });
      } else {
        setLocalReminderCounts((prev) => ({
          ...prev,
          [managerId]: res.reminderLevel ?? currentReminderCount + 1,
        }));
        setMessage({
          type: "success",
          text: `Reminder sent to ${managerName}.`,
        });
      }
    });
  };

  const handleAssignManagerSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!assigningTeam) return;
    setMessage(null);

    startTransition(async () => {
      const res = await assignManagerToTeamAction(
        assigningTeam.id,
        assignManagerInput,
      );
      if (res.error) {
        setMessage({
          type: "error",
          text: "Could not assign the manager. Please try again.",
        });
      } else {
        setMessage({
          type: "success",
          text: `Manager added to ${assigningTeam.name}.`,
        });
        setAssigningTeam(null);
        setAssignManagerInput("");
      }
    });
  };

  const handleUnassignManager = (team: TeamItem, manager: TeamManagerInfo) => {
    setMessage(null);
    startTransition(async () => {
      const res = await unassignManagerFromTeamAction(team.id, manager.userId);
      if (res.error) {
        setMessage({
          type: "error",
          text: "Could not update the team. Please try again.",
        });
      } else {
        setMessage({
          type: "success",
          text: `${manager.fullName} removed from ${team.name}.`,
        });
      }
    });
  };

  const handleApproveManager = (managerId: string, managerName: string) => {
    setMessage(null);
    startTransition(async () => {
      const res = await approveManagerAction(managerId);
      if (res.error) {
        setMessage({
          type: "error",
          text: "Could not approve this request. Please try again.",
        });
      } else {
        setMessage({ type: "success", text: `${managerName} approved.` });
      }
    });
  };

  const handleRejectManager = (managerId: string, managerName: string) => {
    setMessage(null);
    startTransition(async () => {
      const res = await rejectManagerAction(managerId);
      if (res.error) {
        setMessage({
          type: "error",
          text: "Could not decline this request. Please try again.",
        });
      } else {
        setMessage({
          type: "success",
          text: `${managerName}'s request declined.`,
        });
      }
    });
  };

  return (
    <div className="space-y-6">
      {message && (
        <div
          role={message.type === "error" ? "alert" : "status"}
          className={`animate-rise flex items-center justify-between gap-4 rounded-lg border px-4 py-3 text-sm font-medium ${
            message.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
              : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {message.type === "success" ? (
              <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4" />
            )}
            <span>{message.text}</span>
          </div>
          <button
            onClick={() => setMessage(null)}
            className="text-xs font-medium text-current underline-offset-4 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <section
        aria-label="Workspace health"
        className="rail animate-rise grid gap-px overflow-hidden rounded-2xl border border-slate-200 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)_minmax(0,15rem)]"
      >
        <div className="flex flex-col justify-between gap-6 p-6">
          <div>
            <p className="text-sm text-slate-500">Waiting for your decision</p>
            <p className="mt-3 flex items-baseline gap-2">
              <span className="text-6xl font-semibold tabular-nums tracking-tight text-slate-950">
                {pendingManagers.length}
              </span>
              <span className="text-base text-slate-500">
                {pendingManagers.length === 1 ? "manager" : "managers"}
              </span>
            </p>
            {pendingManagers.length > 0 ? (
              <a href="#manager-requests" className="mt-2 inline-block text-sm text-indigo-300 hover:underline">
                Review requests
              </a>
            ) : (
              <p className="mt-2 text-sm text-slate-500">No requests waiting</p>
            )}
          </div>
          <Button
            onClick={() => setShowNewTeamModal(true)}
            className="h-10 w-fit rounded-lg px-4 text-sm font-semibold"
          >
            <Layers aria-hidden="true" />
            Create team
          </Button>
        </div>

        <div className="p-6 lg:border-x lg:border-slate-200">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-sm font-medium text-slate-900">Who runs what</h2>
            <a href="#teams" className="text-xs text-slate-500 hover:text-slate-900">
              {teams.length} {teams.length === 1 ? "team" : "teams"}, {assignedManagers.size} approved{" "}
              {assignedManagers.size === 1 ? "manager" : "managers"}
            </a>
          </div>
          {teams.length === 0 ? (
            <p className="py-6 text-sm text-slate-500">No teams yet. Create the first one to assign a manager.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {teams.map((team) => (
                <li key={team.id} className="rounded-lg border border-slate-200 bg-slate-100/40 px-3 py-2.5">
                  <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: team.color }} />
                    <span className="truncate">{team.name}</span>
                  </p>
                  <p className="mt-0.5 truncate pl-4 text-xs text-slate-500">
                    {team.managers.length === 0
                      ? "No manager yet"
                      : team.managers.map((manager) => manager.fullName).join(", ")}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {teamsWithoutManager > 0 && (
            <p className="mt-3 text-xs text-amber-300">
              {teamsWithoutManager} without a manager. {candidateManagers.length} available to assign.
            </p>
          )}
        </div>

        <div className="flex items-center gap-5 p-6">
          <div className="relative size-24 shrink-0">
            <svg viewBox="0 0 120 120" aria-hidden="true" className="size-full -rotate-90">
              <circle cx="60" cy="60" r="52" fill="none" strokeWidth="8" className="stroke-slate-200" />
              <circle
                cx="60"
                cy="60"
                r="52"
                fill="none"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 52}
                strokeDashoffset={2 * Math.PI * 52 * (1 - (reportsExpected ? reportsIn / reportsExpected : 0))}
                className={reportsExpected > 0 && reportsIn === reportsExpected ? "stroke-emerald-400" : "stroke-amber-400"}
              />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums text-slate-950">
              {reportsIn}/{reportsExpected}
            </span>
          </div>
          <div>
            <p className="text-sm font-medium text-slate-900">Reports in today</p>
            <p className="mt-1 text-xs text-slate-500">
              {reportsExpected === 0
                ? "No managers assigned yet"
                : reportsIn === reportsExpected
                  ? "Everyone has reported"
                  : `${reportsExpected - reportsIn} still due`}
            </p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel
          id="teams"
          className="min-w-0"
          index={5}
          flush
          title="Teams"
          description={`${teams.length} ${teams.length === 1 ? "team" : "teams"} in this workspace`}
        >
          {teams.length === 0 ? (
            <EmptyState
              icon={UserPlus}
              title="No teams yet"
              description="Create your first team, then assign an approved manager to it."
              action={
                <Button
                  onClick={() => setShowNewTeamModal(true)}
                  className="h-9 rounded-lg px-4 text-sm font-semibold"
                >
                  Create team
                </Button>
              }
            />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-136 text-left text-sm">
                <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500 ">
                  <tr>
                    <th className="px-5 py-2.5 font-medium" scope="col">
                      Team
                    </th>
                    <th className="px-5 py-2.5 font-medium" scope="col">
                      Managers
                    </th>
                    <th className="px-5 py-2.5 font-medium" scope="col">
                      Today&apos;s report
                    </th>
                    <th className="px-5 py-2.5 text-right" scope="col">
                      <span className="sr-only">Expand team</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 ">
                  {teams.map((team) => (
                    <TeamRow
                      key={team.id}
                      team={team}
                      reminderCounts={localReminderCounts}
                      isPending={isPending}
                      onAssign={(selectedTeam) => {
                        setAssigningTeam(selectedTeam);
                        setAssignManagerInput("");
                      }}
                      onRemind={(manager, selectedTeam) =>
                        handleNotifyManager(
                          manager.userId,
                          selectedTeam.id,
                          manager.fullName,
                          manager.reminderCount,
                        )
                      }
                      onUnassign={handleUnassignManager}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="grid min-w-0 items-start gap-6 md:grid-cols-2 xl:grid-cols-1">
          <Panel
            id="manager-requests"
            index={6}
            flush
            title="Manager requests"
            action={
              <StatusBadge tone={pendingManagers.length > 0 ? "warning" : "neutral"}>
                {pendingManagers.length} waiting
              </StatusBadge>
            }
          >
            {pendingManagers.length === 0 ? (
              <EmptyState
                icon={UserCheck}
                title="No requests waiting"
                description="Managers who register show up here for your decision."
                className="py-8"
              />
            ) : (
              <ul className="divide-y divide-slate-100 ">
                {pendingManagers.map((mgr) => (
                  <li key={mgr.id} className="space-y-3 px-4 py-3.5 sm:px-5">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={mgr.fullName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {mgr.fullName}
                        </p>
                        <p className="flex items-center gap-1.5 truncate text-xs text-slate-500">
                          <Mail aria-hidden="true" className="size-3 shrink-0" />
                          {mgr.email}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        className="h-8 flex-1 rounded-lg px-4 text-sm"
                        disabled={isPending}
                        onClick={() => handleApproveManager(mgr.id, mgr.fullName)}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 flex-1 rounded-lg px-4 text-sm"
                        disabled={isPending}
                        onClick={() => handleRejectManager(mgr.id, mgr.fullName)}
                      >
                        Decline
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            id="reports"
            index={7}
            title="Today's reports"
            description="Daily reports from team managers"
          >
            {reportsExpected === 0 ? (
              <p className="text-sm text-slate-500">
                Assign a manager to a team to start collecting reports.
              </p>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium tabular-nums text-slate-900">
                      {reportsIn} of {reportsExpected} in
                    </span>
                    <span className="text-xs text-slate-500">
                      {Math.round((reportsIn / reportsExpected) * 100)}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Reports in today"
                    aria-valuemin={0}
                    aria-valuemax={reportsExpected}
                    aria-valuenow={reportsIn}
                    className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 "
                  >
                    <div
                      className="h-full rounded-full bg-indigo-600"
                      style={{ width: `${(reportsIn / reportsExpected) * 100}%` }}
                    />
                  </div>
                </div>
                <ul className="space-y-2">
                  {teams
                    .filter((team) => team.managers.length > 0)
                    .map((team) => {
                      const done = team.managers.filter((m) => m.hasUploadedToday).length;
                      return (
                        <li key={team.id} className="flex items-center justify-between gap-3 text-sm">
                          <span className="truncate text-slate-700">{team.name}</span>
                          <StatusBadge
                            tone={done === team.managers.length ? "success" : done > 0 ? "warning" : "neutral"}
                          >
                            {done}/{team.managers.length}
                          </StatusBadge>
                        </li>
                      );
                    })}
                </ul>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {showNewTeamModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create a team"
          className="animate-fade fixed inset-0 z-50 flex overflow-y-auto overscroll-contain bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowNewTeamModal(false);
          }}
        >
          <Card className="animate-rise m-auto w-full max-w-md rounded-lg border-slate-200 bg-card shadow-md ">
            <CardHeader className="px-5 pt-5">
              <CardTitle className="text-base font-semibold text-slate-900 ">
                Create a team
              </CardTitle>
            </CardHeader>
            <form onSubmit={handleCreateTeamSubmit}>
              <CardContent className="space-y-5 px-6 pb-6 text-sm sm:px-8">
                <div className="space-y-1">
                  <label
                    htmlFor="teamName"
                    className="font-medium text-slate-700 "
                  >
                    Team name
                  </label>
                  <Input
                    id="teamName"
                    name="teamName"
                    placeholder="e.g. Core Platform Engineering"
                    required
                    className="h-11 rounded-lg border-slate-200 "
                  />
                </div>

                <div className="space-y-2">
                  <label className="flex items-center justify-between font-medium text-slate-700 ">
                    <span>Color</span>
                    <span className="font-mono text-xs tabular-nums text-slate-600">
                      {selectedColor}
                    </span>
                  </label>
                  <div className="flex items-center gap-2 flex-wrap">
                    {PRESET_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setSelectedColor(c.value)}
                        className={`h-8 w-8 rounded-full transition-transform flex items-center justify-center ${
                          selectedColor === c.value
                            ? "scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-background"
                            : "hover:opacity-80"
                        }`}
                        style={{ backgroundColor: c.value }}
                        title={c.label}
                      >
                        {selectedColor === c.value && (
                          <Check className="w-3.5 h-3.5 text-white" />
                        )}
                      </button>
                    ))}
                    <input
                      type="color"
                      value={selectedColor}
                      onChange={(e) => setSelectedColor(e.target.value)}
                      className="h-8 w-8 cursor-pointer rounded-full border-0 p-0"
                      title="Custom color"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="managerSelect"
                    className="flex items-center justify-between font-medium text-slate-700 "
                  >
                    <span>Manager</span>
                    <span className="text-xs text-muted-foreground">
                      Approved
                    </span>
                  </label>
                  <div className="relative">
                    <select
                      id="managerSelect"
                      name="managerId"
                      className="h-11 w-full cursor-pointer appearance-none rounded-lg border border-slate-200 bg-card px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 "
                      defaultValue="none"
                    >
                      <option value="none">Assign Later (No Manager)</option>
                      {candidateManagers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} (@{m.username || m.email})
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="text-xs text-slate-500 ">
                    Only approved managers are listed here.
                  </p>
                </div>
              </CardContent>

              <div className="flex justify-end gap-2 border-t border-slate-100 bg-card px-6 py-4 sm:px-8">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-lg border-slate-200 px-4 "
                  onClick={() => setShowNewTeamModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-10 rounded-lg px-4"
                  disabled={isPending}
                >
                  {isPending ? "Creating team..." : "Create team"}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {assigningTeam && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Assign a manager"
          className="animate-fade fixed inset-0 z-50 flex overflow-y-auto overscroll-contain bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setAssigningTeam(null);
              setAssignManagerInput("");
            }
          }}
        >
          <Card className="animate-rise m-auto w-full max-w-md rounded-lg border-slate-200 bg-card shadow-md ">
            <CardHeader className="px-5 pt-5">
              <CardTitle className="text-base font-semibold text-slate-900 ">
                Assign a manager
              </CardTitle>
              <CardDescription className="text-sm text-slate-500 ">
                Add a manager to <strong>{assigningTeam.name}</strong>.
              </CardDescription>
            </CardHeader>
            <form onSubmit={handleAssignManagerSubmit}>
              <CardContent className="space-y-5 px-6 pb-6 text-sm sm:px-8">
                <div className="space-y-1">
                  <label
                    htmlFor="assignManagerSelect"
                    className="flex items-center justify-between font-medium text-slate-700 "
                  >
                    <span>Select a manager</span>
                    <span className="text-xs text-muted-foreground">
                      Approved only
                    </span>
                  </label>
                  <div className="relative">
                    <select
                      id="assignManagerSelect"
                      value={assignManagerInput}
                      onChange={(e) => setAssignManagerInput(e.target.value)}
                      className="h-11 w-full cursor-pointer appearance-none rounded-lg border border-slate-200 bg-card px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 "
                      required
                    >
                      <option value="" disabled>
                        -- Select a manager --
                      </option>
                      {candidateManagers
                        .filter(
                          (manager) =>
                            !assigningTeam.managers.some(
                              (assigned) => assigned.userId === manager.id,
                            ),
                        )
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fullName} (@{m.username || m.email})
                          </option>
                        ))}
                    </select>
                  </div>
                  <p className="text-xs text-slate-500 ">
                    Only managers not already assigned are listed.
                  </p>
                </div>
              </CardContent>

              <div className="flex justify-end gap-2 border-t border-slate-100 bg-card px-6 py-4 sm:px-8">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-lg border-slate-200 px-4 "
                  onClick={() => {
                    setAssigningTeam(null);
                    setAssignManagerInput("");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-10 rounded-lg px-4"
                  disabled={isPending || !assignManagerInput.trim()}
                >
                  {isPending ? "Assigning..." : "Assign manager"}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
