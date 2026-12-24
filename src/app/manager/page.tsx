import { Suspense } from "react";
import { redirect } from "next/navigation";
import { MyShiftSkeleton } from "@/components/dashboard/page-skeletons";
import { getRequestRole, getRequestSession, getRequestWorkspace } from "@/lib/request-session";
import {
  TeamDashboardClient,
  type AttentionItem,
  type EmployeeStatus,
} from "./dashboard-client";
import { deriveLiveStatus, fetchLatestTicks, freshnessMs, type TickSource } from "@/lib/live-status";
import { countPendingWorkApprovals, isJoinRequest, listOtherManagers } from "@/lib/manager-work";
import { MyShift } from "./my-shift";
import { describeExceptions, type AttendanceException } from "@/lib/attendance-exceptions";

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
  approval_status: string | null;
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
  const { supabase, user } = await getRequestSession();
  if (!user) redirect("/login");

  const [roleData, { workspaces, selected }] = await Promise.all([
    getRequestRole(),
    getRequestWorkspace(),
  ]);
  if (!roleData) redirect("/login");
  if (roleData.role !== "manager") {
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  }
  if (roleData.approvalStatus !== "approved") redirect("/pending");

  if (!selected) redirect("/pending");

  const organizationId = selected.id;
  const todayStart = new Date(
    `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
  ).toISOString();
  const [
    membersResult,
    sessionsResult,
    todayReportResult,
    remindersResult,
    pendingWorkCount,
    hoursTodayResult,
    exceptionsResult,
    otherManagers,
  ] = await Promise.all([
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
      .select("id")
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
    countPendingWorkApprovals(supabase, [organizationId]),
    // Worked time is counted in the database: breaks, midnight and time zone included.
    supabase.rpc("team_hours_today", { p_org: organizationId }),
    supabase.rpc("attendance_exceptions", { p_org: organizationId }),
    listOtherManagers(supabase, organizationId, user.id),
  ]);

  logQueryError("team members", membersResult.error);
  logQueryError("work sessions", sessionsResult.error);
  logQueryError("daily report", todayReportResult.error);
  logQueryError("manager reminders", remindersResult.error);
  logQueryError("hours today", hoursTodayResult.error);
  logQueryError("shift exceptions", exceptionsResult.error);
  const todaySeconds =
    (hoursTodayResult.data as { seconds?: number } | null)?.seconds ?? null;

  const allMembers = (membersResult.data ||
    []) as unknown as MemberWithProfile[];
  const activeSessions = (sessionsResult.data || []) as WorkSession[];
  // One server clock reading drives every status on this page.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const shiftStartByUser = new Map(
    activeSessions.map((session) => [session.user_id, session.started_at]),
  );
  const [memberProfilesResult, { ticks: latestTickByUser, failed: activityFailed }] =
    await Promise.all([
      allMembers.length
        ? supabase
            .from("profiles")
            .select("id, email, full_name, approval_status")
            .in("id", [...new Set(allMembers.map((member) => member.user_id))])
        : { data: [], error: null },
      fetchLatestTicks(supabase as unknown as TickSource, organizationId, shiftStartByUser, nowMs),
    ]);
  logQueryError("member profiles", memberProfilesResult.error);
  const memberProfilesById = new Map(
    ((memberProfilesResult.data || []) as MemberProfile[]).map((profile) => [
      profile.id,
      profile,
    ]),
  );
  if (activityFailed) logQueryError("activity events", { message: "query failed" });

  const joinRequests = allMembers.filter((member) =>
    isJoinRequest(member.approval_status, memberProfilesById.get(member.user_id)?.approval_status),
  ).length;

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
    const status = deriveLiveStatus(live, nowMs, freshMs);
    // Offline, on a break or off shift: the app and title do not leave the server.
    const reporting = status === "working" || status === "idle";
    return {
      userId: member.user_id,
      name:
        memberProfilesById.get(member.user_id)?.full_name ||
        memberProfilesById.get(member.user_id)?.email.split("@")[0] ||
        "Unknown",
      email: memberProfilesById.get(member.user_id)?.email || "",
      role: member.role,
      status,
      live,
      sessionId: session?.id || null,
      startedAt: session?.started_at || null,
      lastWindow: (reporting && tick?.windowTitle) || null,
      lastApp: (reporting && tick?.appName) || null,
    };
  });

  // Each item links to the one place where it is handled.
  const attention: AttentionItem[] = describeExceptions(
    (exceptionsResult.data ?? []) as AttendanceException[],
    new Map([
      ...employeeStatuses.map((employee) => [employee.userId, employee.name] as const),
      ...(otherManagers ?? []).map((manager) => [manager.userId, manager.name] as const),
    ]),
    user.id,
  );
  if (joinRequests > 0) {
    attention.push({
      key: "member-requests",
      kind: "member",
      count: joinRequests,
      label: joinRequests === 1 ? "member request" : "member requests",
      description: "People asking to join your team",
      href: "/manager/members#requests",
    });
  }
  if (pendingWorkCount) {
    attention.push({
      key: "manual-time",
      kind: "approval",
      count: pendingWorkCount,
      label: pendingWorkCount === 1 ? "manual entry" : "manual entries",
      description: "Time added by hand, waiting for your review",
      href: "/manager/members#time-requests",
    });
  }
  if (!todayReportResult.data && !todayReportResult.error) {
    attention.push({
      key: "daily-report",
      kind: "report",
      label: "Daily report is due",
      description: "Upload today's team report",
      href: "/manager/analytics?tab=daily",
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
      <p className="flex justify-end">
        <a href="#my-shift" className="text-sm font-medium text-slate-900 underline">
          Go to your shift
        </a>
      </p>
      <TeamDashboardClient
        organizationName={selected.name}
        organizationId={organizationId}
        employeeStatuses={employeeStatuses}
        asOf={new Date(nowMs).toISOString()}
        freshSeconds={freshMs / 1000}
        currentUserRole="manager"
        todaySeconds={todaySeconds}
        attention={attention}
      />
      {/* The team above does not wait for the manager's own shift. */}
      <Suspense fallback={<MyShiftSkeleton />}>
        <MyShift
          supabase={supabase}
          userId={user.id}
          team={selected}
          workspaces={workspaces}
          otherManagers={otherManagers}
        />
      </Suspense>
    </div>
  );
}
