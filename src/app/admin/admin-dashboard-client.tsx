"use client";

import { Fragment, useState, useTransition } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Copy, Check, Download, AlertCircle, Mail } from "lucide-react";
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

export function AdminDashboardClient({
  teams,
  candidateManagers,
  pendingManagers = [],
}: AdminDashboardClientProps) {
  const [openTeamIds, setOpenTeamIds] = useState<Record<string, boolean>>({});
  const [localNotified, setLocalNotified] = useState<Record<string, boolean>>(
    {},
  );

  const [showNewTeamModal, setShowNewTeamModal] = useState(false);
  const [assigningTeam, setAssigningTeam] = useState<TeamItem | null>(null);
  const [assignManagerInput, setAssignManagerInput] = useState("");
  const [selectedColor, setSelectedColor] = useState<string>(
    PRESET_COLORS[0].value,
  );
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const toggleAccordion = (teamId: string) => {
    setOpenTeamIds((prev) => ({
      ...prev,
      [teamId]: !prev[teamId],
    }));
  };

  const handleCopyLink = (code: string) => {
    if (!code) return;
    const link = `${window.location.origin}/join/${code}`;
    navigator.clipboard.writeText(link);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2500);
  };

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
        setLocalNotified((prev) => ({ ...prev, [managerId]: true }));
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
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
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
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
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
            <h2 className="text-lg font-semibold text-slate-900">
              Pending requests ({pendingManagers.length})
            </h2>
          </div>
          <div className="space-y-2">
            {pendingManagers.map((mgr) => (
              <div
                key={mgr.id}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 sm:flex-row sm:items-center sm:px-6"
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
                    className="h-9 rounded-lg bg-slate-900 px-4 text-sm text-white hover:bg-slate-700"
                    disabled={isPending}
                    onClick={() => handleApproveManager(mgr.id, mgr.fullName)}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 rounded-lg border-slate-200 px-4 text-sm text-slate-700 hover:bg-slate-50"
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
        <h2 className="text-lg font-semibold text-slate-900">Teams</h2>
        {teams.length === 0 ? (
          <p className="rounded-2xl border border-slate-200/80 bg-white px-6 py-10 text-sm text-slate-500">
            No teams yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white">
            <table className="w-full min-w-160 text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-4 sm:px-6" scope="col">
                    Team
                  </th>
                  <th className="px-5 py-4 sm:px-6" scope="col">
                    Managers
                  </th>
                  <th className="px-5 py-4 sm:px-6" scope="col">
                    Today&apos;s reports
                  </th>
                  <th className="px-5 py-4 text-right sm:px-6" scope="col">
                    Manage
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teams.map((team) => {
                  const isOpen = Boolean(openTeamIds[team.id]);
                  const isCopied = copiedCode === team.teamCode;

                  return (
                    <Fragment key={team.id}>
                      <tr className="align-middle hover:bg-slate-50/70">
                        <td className="px-5 py-4 sm:px-6">
                          <div className="flex items-center gap-3">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: team.color }}
                            />
                            <span className="font-medium text-slate-900">
                              {team.name}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-4 text-slate-600 sm:px-6">
                          {team.managers.length > 0
                            ? team.managers
                                .map((manager) => manager.fullName)
                                .join(", ")
                            : "Unassigned"}
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-medium ${team.todayReports.length ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                          >
                            {team.todayReports.length ? "Submitted" : "Missing"}
                          </span>
                        </td>
                        <td className="px-5 py-4 text-right sm:px-6">
                          <div className="flex justify-end gap-2">
                            {team.teamCode && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-label={`${isCopied ? "Copied" : "Copy join link for"} ${team.name}`}
                                className="h-9 rounded-lg border-slate-200"
                                onClick={() => handleCopyLink(team.teamCode!)}
                              >
                                {isCopied ? <Check /> : <Copy />}
                                <span className="hidden sm:inline">
                                  {isCopied ? "Copied" : "Join link"}
                                </span>
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              aria-expanded={isOpen}
                              className="h-9 rounded-lg border-slate-200"
                              onClick={() => toggleAccordion(team.id)}
                            >
                              {isOpen ? "Close" : "Manage"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td
                            colSpan={4}
                            className="bg-slate-50 px-5 py-5 sm:px-6"
                          >
                            <div className="space-y-6">
                              <section className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <h3 className="font-semibold text-slate-900">
                                    Assigned managers
                                  </h3>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-9 rounded-lg border-slate-200"
                                    onClick={() => {
                                      setAssigningTeam(team);
                                      setAssignManagerInput("");
                                    }}
                                  >
                                    Assign manager
                                  </Button>
                                </div>
                                {team.managers.length > 0 ? (
                                  <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                                    {team.managers.map((manager) => {
                                      const isCoolingDown =
                                        localNotified[manager.userId] ||
                                        manager.isNotifiedToday;
                                      return (
                                        <li
                                          key={manager.userId}
                                          className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center"
                                        >
                                          <div className="min-w-0">
                                            <p className="font-medium text-slate-900">
                                              {manager.fullName}
                                            </p>
                                            <p className="truncate text-sm text-slate-500">
                                              {manager.email}
                                            </p>
                                            <p className="mt-1 text-xs text-slate-500">
                                              {manager.hasUploadedToday
                                                ? "Report submitted"
                                                : "No report yet"}
                                            </p>
                                          </div>
                                          <div className="flex shrink-0 gap-2">
                                            {!manager.hasUploadedToday && (
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-9 rounded-lg border-slate-200"
                                                disabled={
                                                  isPending ||
                                                  Boolean(isCoolingDown)
                                                }
                                                onClick={() =>
                                                  handleNotifyManager(
                                                    manager.userId,
                                                    team.id,
                                                    manager.fullName,
                                                  )
                                                }
                                              >
                                                {isCoolingDown
                                                  ? "Reminded today"
                                                  : "Remind"}
                                              </Button>
                                            )}
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="outline"
                                              className="h-9 rounded-lg border-slate-200 text-slate-600"
                                              disabled={isPending}
                                              onClick={() =>
                                                handleUnassignManager(
                                                  team,
                                                  manager,
                                                )
                                              }
                                            >
                                              Remove
                                            </Button>
                                          </div>
                                        </li>
                                      );
                                    })}
                                  </ul>
                                ) : (
                                  <p className="rounded-xl bg-white px-4 py-4 text-sm text-slate-500">
                                    No managers assigned.
                                  </p>
                                )}
                              </section>

                              <section className="space-y-3">
                                <div className="flex items-center justify-between gap-3">
                                  <h3 className="font-semibold text-slate-900">
                                    Today&apos;s reports
                                  </h3>
                                  <span className="text-sm text-slate-500">
                                    {team.todayReports.length} submitted
                                  </span>
                                </div>
                                {team.todayReports.length > 0 ? (
                                  <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                                    {team.todayReports.map((report) => (
                                      <li
                                        key={report.id}
                                        className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center"
                                      >
                                        <div className="min-w-0">
                                          <p className="font-medium text-slate-900">
                                            {report.managerName}
                                          </p>
                                          <p className="truncate text-sm text-slate-500">
                                            {report.fileName}
                                          </p>
                                        </div>
                                        <a
                                          href={report.fileUrl}
                                          download={report.fileName}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                        >
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="h-9 rounded-lg border-slate-200"
                                          >
                                            <Download /> Download
                                          </Button>
                                        </a>
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="rounded-xl bg-white px-4 py-4 text-sm text-slate-500">
                                    No reports submitted today.
                                  </p>
                                )}
                              </section>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showNewTeamModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/20 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowNewTeamModal(false);
          }}
        >
          <Card className="w-full max-w-md rounded-2xl border-slate-200/80 bg-white shadow-xl">
            <CardHeader className="px-6 pt-6 sm:px-8">
              <CardTitle className="text-lg font-semibold text-slate-900">
                Create a team
              </CardTitle>
            </CardHeader>
            <form onSubmit={handleCreateTeamSubmit}>
              <CardContent className="space-y-5 px-6 pb-6 text-sm sm:px-8">
                <div className="space-y-1">
                  <label
                    htmlFor="teamName"
                    className="font-medium text-slate-700"
                  >
                    Team Name
                  </label>
                  <Input
                    id="teamName"
                    name="teamName"
                    placeholder="e.g. Core Platform Engineering"
                    required
                    className="h-11 rounded-xl border-slate-200"
                  />
                </div>

                <div className="space-y-2">
                  <label className="flex items-center justify-between font-medium text-slate-700">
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
                    className="flex items-center justify-between font-medium text-slate-700"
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
                      className="h-11 w-full cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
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
                  <p className="text-xs text-slate-500">
                    Only approved managers are listed here.
                  </p>
                </div>
              </CardContent>

              <div className="flex justify-end gap-2 border-t border-slate-100 bg-white px-6 py-4 sm:px-8">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-xl border-slate-200 px-4"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/20 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setAssigningTeam(null);
              setAssignManagerInput("");
            }
          }}
        >
          <Card className="w-full max-w-md rounded-2xl border-slate-200/80 bg-white shadow-xl">
            <CardHeader className="px-6 pt-6 sm:px-8">
              <CardTitle className="text-lg font-semibold text-slate-900">
                Assign a manager
              </CardTitle>
              <CardDescription className="text-sm text-slate-500">
                Add a manager to <strong>{assigningTeam.name}</strong>.
              </CardDescription>
            </CardHeader>
            <form onSubmit={handleAssignManagerSubmit}>
              <CardContent className="space-y-5 px-6 pb-6 text-sm sm:px-8">
                <div className="space-y-1">
                  <label
                    htmlFor="assignManagerSelect"
                    className="flex items-center justify-between font-medium text-slate-700"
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
                      className="h-11 w-full cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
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
                  <p className="text-xs text-slate-500">
                    Only managers not already assigned are listed.
                  </p>
                </div>
              </CardContent>

              <div className="flex justify-end gap-2 border-t border-slate-100 bg-white px-6 py-4 sm:px-8">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-xl border-slate-200 px-4"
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
