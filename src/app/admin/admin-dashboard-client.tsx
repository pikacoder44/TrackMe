"use client";

import { useState, useTransition } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Check, ChevronDown, Download, AlertCircle, Mail } from "lucide-react";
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
      <tr className="align-middle transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70">
        <td className="px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: team.color }}
            />
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {team.name}
            </span>
          </div>
        </td>
        <td className="px-5 py-4 text-slate-600 dark:text-slate-300 sm:px-6">
          {team.managers.length > 0
            ? team.managers.map((manager) => manager.fullName).join(", ")
            : "Unassigned"}
        </td>
        <td className="px-5 py-4 text-right sm:px-6">
          <button
            type="button"
            aria-label={`${isOpen ? "Collapse" : "Expand"} ${team.name}`}
            aria-expanded={isOpen}
            title={`${isOpen ? "Collapse" : "Expand"} ${team.name}`}
            className="inline-flex size-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-indigo-300"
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
        <td colSpan={3} className="p-0">
          <div
            aria-hidden={!isOpen}
            className={`grid overflow-hidden transition-all duration-200 ease-out ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
          >
            <div className="min-h-0 overflow-hidden" inert={!isOpen}>
              <div className="space-y-5 border-t border-slate-200 bg-slate-100/90 px-5 py-5 text-slate-900 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100 sm:px-6">
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="font-semibold">Managers</h3>
                    <Button
                      type="button"
                      size="sm"
                      className="h-9 rounded-lg bg-indigo-600 px-4 text-white transition-colors hover:bg-indigo-500 active:scale-[0.98] dark:bg-indigo-500 dark:hover:bg-indigo-400"
                      onClick={() => onAssign(team)}
                    >
                      Assign Manager
                    </Button>
                  </div>
                  {team.managers.length > 0 ? (
                    <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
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
                              <p className="truncate text-sm text-slate-500 dark:text-slate-400">
                                {manager.email}
                              </p>
                              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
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
                                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
                                >
                                  <Download
                                    aria-hidden="true"
                                    className="size-4"
                                  />
                                  Download Report
                                </a>
                              ) : !manager.hasUploadedToday ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-9 rounded-lg bg-sky-600 px-3 text-white transition-colors hover:bg-sky-500 active:scale-[0.98] disabled:bg-slate-400 dark:bg-sky-500 dark:hover:bg-sky-400"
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
                    <p className="rounded-xl border border-slate-200 bg-white px-4 py-4 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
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
    <div className="space-y-8">
      {message && (
        <div
          className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 text-sm font-medium ${
            message.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
              : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {message.type === "success" ? (
              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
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

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Manager approvals
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            onClick={() => setShowNewTeamModal(true)}
            className="h-10 rounded-xl px-4 text-sm font-semibold"
          >
            Create team
          </Button>
        </div>
      </div>

      {/* Pending Manager Approval Queue */}
      {pendingManagers.length > 0 ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Pending requests ({pendingManagers.length})
            </h2>
          </div>
          <div className="space-y-2">
            {pendingManagers.map((mgr) => (
              <div
                key={mgr.id}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:px-6"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold text-sm text-foreground">
                    {mgr.fullName}{" "}
                    <span className="font-mono text-xs text-muted-foreground font-normal">
                      (@{mgr.username})
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Mail className="w-3 h-3" />
                    <span>{mgr.email}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    className="h-9 rounded-lg bg-emerald-600 px-4 text-sm text-white transition-colors hover:bg-emerald-500"
                    disabled={isPending}
                    onClick={() => handleApproveManager(mgr.id, mgr.fullName)}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 rounded-lg border-rose-200 px-4 text-sm text-rose-700 transition-colors hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/50"
                    disabled={isPending}
                    onClick={() => handleRejectManager(mgr.id, mgr.fullName)}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No manager requests to review.
        </p>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Teams
        </h2>
        {teams.length === 0 ? (
          <p className="rounded-2xl border border-slate-200/80 bg-white px-6 py-10 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            No teams yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-120 text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-4 sm:px-6" scope="col">
                    Team
                  </th>
                  <th className="px-5 py-4 sm:px-6" scope="col">
                    Managers
                  </th>
                  <th className="px-5 py-4 text-right sm:px-6" scope="col">
                    <span className="sr-only">Expand team</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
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
      </section>

      {showNewTeamModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowNewTeamModal(false);
          }}
        >
          <Card className="w-full max-w-md rounded-2xl border-slate-200/80 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <CardHeader className="px-6 pt-6 sm:px-8">
              <CardTitle className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Create a team
              </CardTitle>
            </CardHeader>
            <form onSubmit={handleCreateTeamSubmit}>
              <CardContent className="space-y-5 px-6 pb-6 text-sm sm:px-8">
                <div className="space-y-1">
                  <label
                    htmlFor="teamName"
                    className="font-medium text-slate-700 dark:text-slate-300"
                  >
                    Team Name
                  </label>
                  <Input
                    id="teamName"
                    name="teamName"
                    placeholder="e.g. Core Platform Engineering"
                    required
                    className="h-11 rounded-xl border-slate-200 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                <div className="space-y-2">
                  <label className="flex items-center justify-between font-medium text-slate-700 dark:text-slate-300">
                    <span>Color Accent</span>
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
                            : "hover:scale-105"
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
                      title="Custom Color"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="managerSelect"
                    className="flex items-center justify-between font-medium text-slate-700 dark:text-slate-300"
                  >
                    <span>Manager</span>
                    <span className="text-[10px] text-muted-foreground">
                      Approved
                    </span>
                  </label>
                  <div className="relative">
                    <select
                      id="managerSelect"
                      name="managerId"
                      className="h-11 w-full cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Only approved managers are listed here.
                  </p>
                </div>
              </CardContent>

              <div className="flex justify-end gap-2 border-t border-slate-100 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900 sm:px-8">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-xl border-slate-200 px-4 dark:border-slate-700 dark:hover:bg-slate-800"
                  onClick={() => setShowNewTeamModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-10 rounded-xl px-4"
                  disabled={isPending}
                >
                  {isPending ? "Creating Team..." : "Create Team"}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {assigningTeam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setAssigningTeam(null);
              setAssignManagerInput("");
            }
          }}
        >
          <Card className="w-full max-w-md rounded-2xl border-slate-200/80 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <CardHeader className="px-6 pt-6 sm:px-8">
              <CardTitle className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Assign a manager
              </CardTitle>
              <CardDescription className="text-sm text-slate-500 dark:text-slate-400">
                Add a manager to <strong>{assigningTeam.name}</strong>.
              </CardDescription>
            </CardHeader>
            <form onSubmit={handleAssignManagerSubmit}>
              <CardContent className="space-y-5 px-6 pb-6 text-sm sm:px-8">
                <div className="space-y-1">
                  <label
                    htmlFor="assignManagerSelect"
                    className="flex items-center justify-between font-medium text-slate-700 dark:text-slate-300"
                  >
                    <span>Select a manager</span>
                    <span className="text-[10px] text-muted-foreground">
                      Approved only
                    </span>
                  </label>
                  <div className="relative">
                    <select
                      id="assignManagerSelect"
                      value={assignManagerInput}
                      onChange={(e) => setAssignManagerInput(e.target.value)}
                      className="h-11 w-full cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Only managers not already assigned are listed.
                  </p>
                </div>
              </CardContent>

              <div className="flex justify-end gap-2 border-t border-slate-100 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900 sm:px-8">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-xl border-slate-200 px-4 dark:border-slate-700 dark:hover:bg-slate-800"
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
                  className="h-10 rounded-xl px-4"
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
