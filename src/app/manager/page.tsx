import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  TeamDashboardClient,
  type AttentionItem,
  type EmployeeStatus,
} from "./dashboard-client";
import {
  PendingApprovals,
  type PendingMember,
} from "@/components/dashboard/pending-approvals";
import { DailyReportUploader } from "@/components/dashboard/daily-report-uploader";
import { deriveLiveStatus, fetchLatestTicks, freshnessMs, type TickSource } from "@/lib/live-status";
import { countPendingWorkApprovals, getSelectedWorkspace } from "@/lib/manager-work";

interface MemberWithProfile {
  id: string;
  user_id: string;
  role: string;
  approval_status: string | null;
  created_at: string;
}

interface MemberProfile {
  id: string;
  email: string;
  full_name: string | null;
  username: string | null;
  role: string;
  approval_status: string;
  created_at: string;
}

interface WorkSession {
  id: string;
  user_id: string;
  status: string;
  started_at: string;
}

const REMINDER_STYLES = {
  1: "border-slate-300 bg-slate-500/10 text-slate-700",
  2: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  3: "border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300",
} as const;

function logQueryError(query: string, error: unknown) {
  if (!error) return;
  const err = error as { code?: string; message?: string; details?: string; hint?: string };
  console.error(`[manager dashboard] ${query} failed:`, {
    code: err.code,
    message: err.message,
    details: err.details,
    hint: err.hint,
  });
}

export default async function ManagerDashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.role !== "manager") {
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  }
  if (roleData.approvalStatus !== "approved") redirect("/pending");

  const { selected } = await getSelectedWorkspace(supabase, user.id);
  if (!selected) redirect("/pending");

  const organizationId = selected.id;
  const todayStart = new Date(
    `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
  ).toISOString();
  const [
    orgResult,
    membersResult,
    pendingMemberRequestsResult,
    sessionsResult,
    todayReportResult,
    remindersResult,
    todaySessionsResult,
    pendingWorkCount,
  ] = await Promise.all([
    supabase
      .from("organizations")
      .select("id, name")
      .eq("id", organizationId)
      .maybeSingle(),
    supabase
      .from("organization_members")
      .select("id, user_id, role, approval_status, created_at")
      .eq("organization_id", organizationId)
      .eq("role", "member"),
    supabase
      .from("organization_members")
      .select("id, user_id, role, approval_status, created_at")
      .eq("organization_id", organizationId)
      .eq("role", "member"),
    supabase
      .from("work_sessions")
      .select("id, user_id, status, started_at")
      .eq("organization_id", organizationId)
      .in("status", ["active", "paused"]),
    supabase
      .from("daily_reports")
      .select("id, file_name, file_url, created_at")
      .eq("organization_id", organizationId)
      .eq("report_date", new Date().toISOString().slice(0, 10))
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("manager_notifications")
      .select("id, reminder_level, notified_at")
      .eq("manager_id", user.id)
      .eq("organization_id", organizationId)
      .gte("notified_at", todayStart)
      .order("notified_at", { ascending: true }),
    supabase
      .from("work_sessions")
      .select("started_at, ended_at")
      .eq("organization_id", organizationId)
      .gte("started_at", todayStart)
      .not("ended_at", "is", null),
    countPendingWorkApprovals(supabase, [organizationId]),
  ]);

  logQueryError("organization", orgResult.error);
  logQueryError("team members", membersResult.error);
  logQueryError(
    "pending member memberships",
    pendingMemberRequestsResult.error,
  );
  logQueryError("work sessions", sessionsResult.error);
  logQueryError("daily report", todayReportResult.error);
  logQueryError("manager reminders", remindersResult.error);
  logQueryError("today's finished shifts", todaySessionsResult.error);

  const completedTodaySeconds = (todaySessionsResult.data || []).reduce(
    (total, shift) =>
      total +
      Math.max(
        0,
        Math.floor(
          (Date.parse(shift.ended_at as string) -
            Date.parse(shift.started_at as string)) /
            1000,
        ),
      ),
    0,
  );

  const allMembers = (membersResult.data ||
    []) as unknown as MemberWithProfile[];
  const pendingRequestRows = (pendingMemberRequestsResult.data ||
    []) as unknown as MemberWithProfile[];
  const memberProfileIds = [
    ...new Set(allMembers.map((member) => member.user_id)),
  ];
  const pendingProfileIds = [
    ...new Set(pendingRequestRows.map((member) => member.user_id)),
  ];
  const [memberProfilesResult, pendingProfilesResult] = await Promise.all([
    memberProfileIds.length
      ? supabase
          .from("profiles")
          .select(
            "id, email, full_name, username, role, approval_status, created_at",
          )
          .in("id", memberProfileIds)
      : Promise.resolve({ data: [], error: null }),
    pendingProfileIds.length
      ? supabase
          .from("profiles")
          .select(
            "id, email, full_name, username, role, approval_status, created_at",
          )
          .in("id", pendingProfileIds)
          .eq("role", "member")
          .eq("approval_status", "pending")
      : Promise.resolve({ data: [], error: null }),
  ]);
  logQueryError("member profiles", memberProfilesResult.error);
  logQueryError("pending member profiles", pendingProfilesResult.error);
  const memberProfilesById = new Map(
    ((memberProfilesResult.data || []) as MemberProfile[]).map((profile) => [
      profile.id,
      profile,
    ]),
  );
  const pendingProfilesById = new Map(
    ((pendingProfilesResult.data || []) as MemberProfile[]).map((profile) => [
      profile.id,
      profile,
    ]),
  );
  const activeSessions = (sessionsResult.data || []) as WorkSession[];

  // One server clock reading drives every status on this page.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const shiftStartByUser = new Map(
    activeSessions.map((session) => [session.user_id, session.started_at]),
  );
  const { ticks: latestTickByUser, failed: activityFailed } =
    await fetchLatestTicks(supabase as unknown as TickSource, organizationId, shiftStartByUser, nowMs);
  if (activityFailed) logQueryError("activity events", { message: "query failed" });

  const pendingMembers: PendingMember[] = pendingRequestRows
    .filter((member) => pendingProfilesById.has(member.user_id))
    .map((member) => ({
      id: member.id,
      userId: member.user_id,
      fullName:
        pendingProfilesById.get(member.user_id)?.full_name ||
        pendingProfilesById.get(member.user_id)?.email.split("@")[0] ||
        "Unknown",
      username:
        pendingProfilesById.get(member.user_id)?.username ||
        pendingProfilesById.get(member.user_id)?.email.split("@")[0] ||
        "unknown",
      email: pendingProfilesById.get(member.user_id)?.email || "",
      createdAt:
        pendingProfilesById.get(member.user_id)?.created_at ||
        member.created_at,
    }));

  const approvedMembers = allMembers.filter(
    (member) =>
      member.approval_status !== "pending" &&
      member.approval_status !== "rejected",
  );

  const sessionByUser = new Map(
    activeSessions.map((session) => [session.user_id, session]),
  );
  const freshMs = freshnessMs();

  const employeeStatuses: EmployeeStatus[] = approvedMembers.map((member) => {
    const session = sessionByUser.get(member.user_id);
    const tick = latestTickByUser.get(member.user_id);
    const live = {
      sessionStatus: session ? (session.status === "paused" ? "paused" : "active") : null,
      sessionStartedAt: session?.started_at || null,
      lastTickType: tick?.tickType || null,
      lastActivityAt: tick?.recordedAt || null,
    } as const;
    return {
      userId: member.user_id,
      name:
        memberProfilesById.get(member.user_id)?.full_name ||
        memberProfilesById.get(member.user_id)?.email.split("@")[0] ||
        "Unknown",
      email: memberProfilesById.get(member.user_id)?.email || "",
      role: member.role,
      status: deriveLiveStatus(live, nowMs, freshMs),
      live,
      sessionId: session?.id || null,
      startedAt: session?.started_at || null,
      lastWindow: tick?.windowTitle || null,
      lastApp: tick?.appName || null,
    };
  });

  const todayReport = todayReportResult.data
    ? {
        id: todayReportResult.data.id,
        fileName: todayReportResult.data.file_name,
        fileUrl: todayReportResult.data.file_url,
        createdAt: todayReportResult.data.created_at,
      }
    : null;

  const memberRequestsFailed = Boolean(
    pendingMemberRequestsResult.error || pendingProfilesResult.error,
  );
  // Two separate queues: people asking to join, and hours submitted by
  // existing members. Each links to the place where it is handled.
  const attention: AttentionItem[] = [];
  if (pendingMembers.length > 0) {
    attention.push({
      key: "member-requests",
      kind: "member",
      count: pendingMembers.length,
      label: pendingMembers.length === 1 ? "member request" : "member requests",
      description: "People asking to join your team",
      href: "#approvals",
    });
  }
  if (pendingWorkCount) {
    attention.push({
      key: "work-approvals",
      kind: "approval",
      count: pendingWorkCount,
      label: pendingWorkCount === 1 ? "work approval" : "work approvals",
      description: "Hours submitted by your team, waiting for review",
      href: "/manager/members",
    });
  }
  if (!todayReport) {
    attention.push({
      key: "daily-report",
      kind: "report",
      label: "Daily report is due",
      description: "Upload today's team report",
      href: "#report",
    });
  }

  return (
    <div className="space-y-6">
      {remindersResult.data?.map((reminder) => {
        const level = Math.min(
          3,
          Math.max(1, Number(reminder.reminder_level) || 1),
        ) as 1 | 2 | 3;

        return (
          <aside
            key={reminder.id}
            className={`rounded-lg border px-4 py-3 ${REMINDER_STYLES[level]}`}
            role="status"
          >
            <p className="font-semibold">Report reminder ({level} of 3)</p>
            <p className="mt-1 text-sm opacity-90">
              Please upload today&apos;s team report.
            </p>
          </aside>
        );
      })}
      <TeamDashboardClient
        organizationName={orgResult.data?.name || "Team"}
        organizationId={organizationId}
        employeeStatuses={employeeStatuses}
        asOf={new Date(nowMs).toISOString()}
        freshSeconds={freshMs / 1000}
        currentUserRole="manager"
        completedTodaySeconds={completedTodaySeconds}
        attention={attention}
        aside={
          <>
            {(pendingMembers.length > 0 || memberRequestsFailed) && (
              <div id="approvals" className="scroll-mt-20">
                <PendingApprovals
                  pendingMembers={pendingMembers}
                  loadError={memberRequestsFailed}
                />
              </div>
            )}
            <div id="report" className="scroll-mt-20">
              <DailyReportUploader
                organizationId={organizationId}
                todayReport={todayReport}
              />
            </div>
          </>
        }
      />
    </div>
  );
}
