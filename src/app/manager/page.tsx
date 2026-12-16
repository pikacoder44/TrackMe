import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  TeamDashboardClient,
  type EmployeeStatus,
  type ManagerActivityEvent,
} from "./dashboard-client";
import {
  PendingApprovals,
  type PendingMember,
} from "@/components/dashboard/pending-approvals";
import { DailyReportUploader } from "@/components/dashboard/daily-report-uploader";

interface MemberWithProfile {
  id: string;
  user_id: string;
  role: string;
  approval_status: string | null;
  created_at: string;
  profile: {
    full_name: string | null;
    email: string;
    username: string | null;
  } | null;
}

interface WorkSession {
  id: string;
  user_id: string;
  status: string;
  started_at: string;
}

const REMINDER_STYLES = {
  1: "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  2: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  3: "border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300",
} as const;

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

  const { data: approvedAssignment } = await supabase
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", user.id)
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .limit(1)
    .maybeSingle();
  if (!approvedAssignment) redirect("/pending");

  const organizationId = approvedAssignment.organization_id;
  const todayStart = new Date(
    `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
  ).toISOString();
  const [
    orgResult,
    membersResult,
    sessionsResult,
    todayReportResult,
    remindersResult,
  ] = await Promise.all([
    supabase
      .from("organizations")
      .select("id, name")
      .eq("id", organizationId)
      .maybeSingle(),
    supabase
      .from("organization_members")
      .select(
        "id, user_id, role, approval_status, created_at, profile:profiles(full_name, email, username)",
      )
      .eq("organization_id", organizationId),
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
  ]);

  const allMembers = (membersResult.data ||
    []) as unknown as MemberWithProfile[];
  const activeSessions = (sessionsResult.data || []) as WorkSession[];
  const activeSessionIds = activeSessions.map((session) => session.id);

  const twelveHoursAgo = new Date(
    // eslint-disable-next-line react-hooks/purity
    Date.now() - 12 * 60 * 60 * 1000,
  ).toISOString();

  const eventsResult = activeSessionIds.length
    ? await supabase
        .from("activity_events")
        .select(
          "id, user_id, session_id, event_type, window_title, app_name, recorded_at, payload",
        )
        .eq("organization_id", organizationId)
        .in("session_id", activeSessionIds)
        .gte("recorded_at", twelveHoursAgo)
        .order("recorded_at", { ascending: false })
        .limit(100)
    : { data: [] };

  const pendingMembers: PendingMember[] = allMembers
    .filter((member) => member.role === "member")
    .filter((member) => member.approval_status === "pending")
    .map((member) => ({
      id: member.id,
      userId: member.user_id,
      fullName:
        member.profile?.full_name ||
        member.profile?.email?.split("@")[0] ||
        "Unknown",
      username:
        member.profile?.username ||
        member.profile?.email?.split("@")[0] ||
        "unknown",
      email: member.profile?.email || "",
      createdAt: member.created_at,
    }));

  const approvedMembers = allMembers.filter(
    (member) =>
      member.role === "member" &&
      member.approval_status !== "pending" &&
      member.approval_status !== "rejected",
  );

  const rawEvents: ManagerActivityEvent[] = (
    (eventsResult.data || []) as Array<{
      id: string;
      user_id: string;
      session_id: string;
      event_type: string;
      window_title: string | null;
      app_name: string | null;
      recorded_at: string;
      payload: Record<string, unknown> | null;
    }>
  ).map((event) => {
    const payload = event.payload || {};
    return {
      id: event.id,
      userId: event.user_id,
      sessionId: event.session_id,
      eventType: event.event_type,
      windowTitle:
        event.window_title || (payload.window_title as string) || null,
      appName: event.app_name || (payload.app_name as string) || "Web Browser",
      recordedAt: event.recorded_at,
    };
  });

  const sessionByUser = new Map(
    activeSessions.map((session) => [session.user_id, session]),
  );
  const latestEventByUser = new Map<string, ManagerActivityEvent>();
  for (const event of rawEvents) {
    if (!latestEventByUser.has(event.userId))
      latestEventByUser.set(event.userId, event);
  }

  const employeeStatuses: EmployeeStatus[] = approvedMembers.map((member) => {
    const session = sessionByUser.get(member.user_id);
    const latestEvent = latestEventByUser.get(member.user_id);
    return {
      userId: member.user_id,
      name:
        member.profile?.full_name ||
        member.profile?.email?.split("@")[0] ||
        "Unknown",
      email: member.profile?.email || "",
      role: member.role,
      status: session
        ? session.status === "paused"
          ? "paused"
          : "active"
        : "offline",
      sessionId: session?.id || null,
      startedAt: session?.started_at || null,
      lastWindow: latestEvent?.windowTitle || null,
      lastApp: latestEvent?.appName || null,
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
            className={`rounded-xl border px-4 py-3 ${REMINDER_STYLES[level]}`}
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
        rawEvents={rawEvents}
        currentUserRole="manager"
      />
      <PendingApprovals pendingMembers={pendingMembers} />
      <DailyReportUploader
        organizationId={organizationId}
        todayReport={todayReport}
      />
    </div>
  );
}
