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
import {
  Users,
  Plus,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Bell,
  Clock,
  AlertCircle,
  Building2,
  Mail,
  User,
  UserPlus,
  UserMinus,
} from "lucide-react";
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
        setMessage({ type: "error", text: res.error });
      } else {
        setMessage({
          type: "success",
          text: `Team "${res.team?.name}" successfully created with Code ${res.team?.team_code}.`,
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
        setMessage({ type: "error", text: res.error });
      } else {
        setLocalNotified((prev) => ({ ...prev, [managerId]: true }));
        setMessage({
          type: "success",
          text: `Notification dispatched to ${managerName}. 24-hour cool-down active.`,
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
        setMessage({ type: "error", text: res.error });
      } else {
        setMessage({
          type: "success",
          text: `Manager successfully assigned to ${assigningTeam.name}.`,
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
        setMessage({ type: "error", text: res.error });
      } else {
        setMessage({
          type: "success",
          text: `${manager.fullName} unassigned from ${team.name}.`,
        });
      }
    });
  };

  const handleApproveManager = (managerId: string, managerName: string) => {
    setMessage(null);
    startTransition(async () => {
      const res = await approveManagerAction(managerId);
      if (res.error) {
        setMessage({ type: "error", text: res.error });
      } else {
        setMessage({ type: "success", text: `${managerName} approved. They can now be assigned to a team.` });
      }
    });
  };

  const handleRejectManager = (managerId: string, managerName: string) => {
    setMessage(null);
    startTransition(async () => {
      const res = await rejectManagerAction(managerId);
      if (res.error) {
        setMessage({ type: "error", text: res.error });
      } else {
        setMessage({ type: "success", text: `${managerName}'s application rejected.` });
      }
    });
  };

  return (
    <div className="space-y-6">
      {message && (
        <div
          className={`p-4 rounded-xl border text-xs font-medium flex items-center justify-between shadow-sm animate-in fade-in ${
            message.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200"
              : "bg-destructive/10 border-destructive/20 text-destructive"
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
            className="text-[11px] font-semibold uppercase opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b">
        <div className="space-y-1">
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">
            Super Admin Portal
          </h1>
          <p className="text-xs md:text-sm text-muted-foreground">
            Organization and team assignments, co-manager oversight, and daily executive reports.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            onClick={() => setShowNewTeamModal(true)}
            className="h-10 text-xs font-semibold gap-2 shadow-xs"
          >
            <Plus className="w-4 h-4" />
            New Team
          </Button>
        </div>
      </div>

      {/* Pending Manager Approval Queue */}
      {pendingManagers.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-amber-600" />
            <h2 className="text-sm font-bold tracking-tight">
              Pending Manager Approvals ({pendingManagers.length})
            </h2>
          </div>
          <div className="space-y-2">
            {pendingManagers.map((mgr) => (
              <div
                key={mgr.id}
                className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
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
                    className="text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                    disabled={isPending}
                    onClick={() => handleApproveManager(mgr.id, mgr.fullName)}
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs gap-1.5 text-destructive border-destructive/40 hover:bg-destructive/10"
                    disabled={isPending}
                    onClick={() => handleRejectManager(mgr.id, mgr.fullName)}
                  >
                    Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-3">
        {teams.map((team) => {
          const isOpen = Boolean(openTeamIds[team.id]);
          const isCopied = copiedCode === team.teamCode;

          return (
            <Card
              key={team.id}
              className="border-border/60 shadow-sm transition-all duration-200 overflow-hidden"
              style={{ borderLeftWidth: "4px", borderLeftColor: team.color }}
            >
              <div
                onClick={() => toggleAccordion(team.id)}
                className="p-4 flex items-center justify-between cursor-pointer hover:bg-muted/30 transition-colors select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-3.5 h-3.5 rounded-full shrink-0 shadow-sm"
                    style={{ backgroundColor: team.color }}
                  />
                  <div className="min-w-0">
                    <div className="font-bold text-sm md:text-base text-foreground truncate flex items-center gap-2">
                      <span>{team.name}</span>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-muted text-muted-foreground border">
                        {team.teamCode || "NO-CODE"}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {team.managers.length > 0 ? (
                        <span>
                          Co-Managers: {team.managers.map((manager) => manager.fullName).join(", ")}
                        </span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400 font-medium">
                          No Manager Assigned
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {team.teamCode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCopyLink(team.teamCode!);
                      }}
                      className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md bg-muted/60 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors border"
                      title="Copy Team Join Link"
                    >
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span className="text-[11px] font-medium">
                        {isCopied ? "Link Copied" : "Join Link"}
                      </span>
                    </button>
                  )}

                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-muted text-muted-foreground border">
                    {team.managers.length} {team.managers.length === 1 ? "manager" : "managers"}
                  </span>

                  <div className="text-muted-foreground">
                    {isOpen ? (
                      <ChevronUp className="w-5 h-5" />
                    ) : (
                      <ChevronDown className="w-5 h-5" />
                    )}
                  </div>
                </div>
              </div>

              {isOpen && (
                <CardContent className="p-4 pt-2 border-t border-border/40 space-y-4 bg-muted/10 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" />
                      <span>Assigned Co-Managers ({team.managers.length})</span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs font-semibold gap-1.5 shrink-0"
                      onClick={() => {
                        setAssigningTeam(team);
                        setAssignManagerInput("");
                      }}
                    >
                      <UserPlus className="w-3.5 h-3.5" /> Assign Co-Manager
                    </Button>
                  </div>

                  {team.managers.length > 0 ? (
                    <div className="space-y-2">
                      {team.managers.map((manager) => {
                        const isCoolingDown =
                          localNotified[manager.userId] || manager.isNotifiedToday;
                        return (
                          <div
                            key={manager.userId}
                            className="p-3 rounded-lg border bg-background flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-semibold text-sm text-foreground truncate">
                                {manager.fullName}{" "}
                                <span className="font-mono text-xs text-muted-foreground font-normal">
                                  (@{manager.username})
                                </span>
                              </div>
                              <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                                <Mail className="w-3 h-3" />
                                <span className="truncate">{manager.email}</span>
                              </div>
                              <span className={`inline-flex text-[10px] font-semibold uppercase px-2 py-0.5 rounded border ${manager.hasUploadedToday ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/20" : "bg-amber-500/10 text-amber-800 border-amber-500/30"}`}>
                                {manager.hasUploadedToday ? "Report Submitted" : "Report Missing"}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {!manager.hasUploadedToday && (
                                <Button
                                  size="sm"
                                  variant={isCoolingDown ? "outline" : "default"}
                                  className="text-xs gap-1.5"
                                  disabled={isPending || Boolean(isCoolingDown)}
                                  onClick={() => handleNotifyManager(manager.userId, team.id, manager.fullName)}
                                >
                                  {isCoolingDown ? <Clock className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
                                  {isCoolingDown ? "Notified Today" : "Notify"}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs gap-1.5 text-destructive hover:text-destructive"
                                disabled={isPending}
                                onClick={() => handleUnassignManager(team, manager)}
                              >
                                <UserMinus className="w-3.5 h-3.5" /> Unassign
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground border border-dashed rounded-lg p-4">
                      No approved managers are assigned to this team.
                    </p>
                  )}

                  <section className="p-4 rounded-xl border border-border/80 bg-muted/40 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Today&apos;s Executive Reports</span>
                      </div>
                      <span className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded border ${team.todayReports.length ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/20" : "bg-amber-500/10 text-amber-800 border-amber-500/30"}`}>
                        {team.todayReports.length ? `${team.todayReports.length} submitted` : "Missing"}
                      </span>
                    </div>
                    {team.todayReports.length > 0 ? (
                      <div className="space-y-2">
                        {team.todayReports.map((report) => (
                          <div key={report.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="font-semibold text-foreground">{report.managerName}</div>
                              <div className="text-muted-foreground truncate">{report.fileName} · {new Date(report.createdAt).toLocaleTimeString()}</div>
                            </div>
                            <a href={report.fileUrl} download={report.fileName} target="_blank" rel="noopener noreferrer">
                              <Button size="sm" variant="outline" className="text-xs gap-1.5">
                                <Download className="w-3.5 h-3.5" /> Download
                              </Button>
                            </a>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No assigned co-manager has submitted a report today.
                      </p>
                    )}
                  </section>
                </CardContent>
              )}
            </Card>
          );
        })}

        {teams.length === 0 && (
          <div className="p-12 text-center rounded-xl border border-dashed bg-muted/20 text-muted-foreground space-y-3">
            <Building2 className="w-8 h-8 mx-auto text-muted-foreground" />
            <div className="font-bold text-sm text-foreground">
              No Departments Created Yet
            </div>
            <p className="text-xs max-w-sm mx-auto">
              Click the + New Team button above to create a team, select a color
              accent, and assign an approved manager.
            </p>
          </div>
        )}
      </div>

      {showNewTeamModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-in fade-in"
          onClick={(e) => { if (e.target === e.currentTarget) setShowNewTeamModal(false); }}
        >
          <Card className="w-full max-w-md shadow-2xl border-border/80">
            <CardHeader>
              <CardTitle className="text-lg font-bold">
                Create New Department Team
              </CardTitle>
              <CardDescription className="text-xs">
                Configure department identity, select a color accent, and assign
                an approved manager.
              </CardDescription>
            </CardHeader>
            <form onSubmit={handleCreateTeamSubmit}>
              <CardContent className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label
                    htmlFor="teamName"
                    className="font-semibold text-muted-foreground"
                  >
                    Team Name
                  </label>
                  <Input
                    id="teamName"
                    name="teamName"
                    placeholder="e.g. Core Platform Engineering"
                    required
                    className="h-10 text-xs"
                  />
                </div>

                <div className="space-y-2">
                  <label className="font-semibold text-muted-foreground flex items-center justify-between">
                    <span>Color Accent</span>
                    <span className="font-mono text-[11px] text-foreground">
                      {selectedColor}
                    </span>
                  </label>
                  <div className="flex items-center gap-2 flex-wrap">
                    {PRESET_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setSelectedColor(c.value)}
                        className={`w-7 h-7 rounded-full transition-transform flex items-center justify-center ${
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
                      className="w-7 h-7 rounded-full p-0 border-0 cursor-pointer"
                      title="Custom Color"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="managerSelect"
                    className="font-semibold text-muted-foreground flex items-center justify-between"
                  >
                    <span>Supervising Manager</span>
                    <span className="text-[10px] text-muted-foreground">
                      Approved Only
                    </span>
                  </label>
                  <div className="relative">
                    <select
                      id="managerSelect"
                      name="managerId"
                      className="w-full h-10 px-3 pl-8 text-xs rounded-md border border-input bg-background text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring appearance-none cursor-pointer"
                      defaultValue="none"
                    >
                      <option value="none">Assign Later (No Manager)</option>
                      {candidateManagers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} (@{m.username || m.email})
                        </option>
                      ))}
                    </select>
                    <User className="w-4 h-4 text-muted-foreground absolute left-2.5 top-3 pointer-events-none" />
                    <ChevronDown className="w-4 h-4 text-muted-foreground absolute right-2.5 top-3 pointer-events-none opacity-60" />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Only approved managers appear here. Approve pending registrations above first.
                  </p>
                </div>
              </CardContent>

              <div className="p-4 border-t flex justify-end gap-2 bg-muted/20">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowNewTeamModal(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={isPending}>
                  {isPending ? "Creating Team..." : "Create Team"}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {assigningTeam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-in fade-in"
          onClick={(e) => { if (e.target === e.currentTarget) { setAssigningTeam(null); setAssignManagerInput(""); } }}
        >
          <Card className="w-full max-w-md shadow-2xl border-border/80">
            <CardHeader>
              <CardTitle className="text-lg font-bold">
                Assign Co-Manager
              </CardTitle>
              <CardDescription className="text-xs">
                Add an approved manager to{" "}
                <strong>{assigningTeam.name}</strong>.
              </CardDescription>
            </CardHeader>
            <form onSubmit={handleAssignManagerSubmit}>
              <CardContent className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label
                    htmlFor="assignManagerSelect"
                    className="font-semibold text-muted-foreground flex items-center justify-between"
                  >
                    <span>Select Co-Manager</span>
                    <span className="text-[10px] text-muted-foreground">
                      Approved Managers
                    </span>
                  </label>
                  <div className="relative">
                    <select
                      id="assignManagerSelect"
                      value={assignManagerInput}
                      onChange={(e) => setAssignManagerInput(e.target.value)}
                      className="w-full h-10 px-3 pl-8 text-xs rounded-md border border-input bg-background text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring appearance-none cursor-pointer"
                      required
                    >
                      <option value="" disabled>
                        -- Select an Approved Co-Manager --
                      </option>
                      {candidateManagers
                        .filter((manager) => !assigningTeam.managers.some((assigned) => assigned.userId === manager.id))
                        .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} (@{m.username || m.email})
                        </option>
                      ))}
                    </select>
                    <User className="w-4 h-4 text-muted-foreground absolute left-2.5 top-3 pointer-events-none" />
                    <ChevronDown className="w-4 h-4 text-muted-foreground absolute right-2.5 top-3 pointer-events-none opacity-60" />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Only approved managers not already assigned to this team are listed.
                  </p>
                </div>
              </CardContent>

              <div className="p-4 border-t flex justify-end gap-2 bg-muted/20">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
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
                  disabled={isPending || !assignManagerInput.trim()}
                >
                  {isPending ? "Assigning..." : "Assign Co-Manager"}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
