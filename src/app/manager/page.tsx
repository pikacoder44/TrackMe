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
import { TeamActivityChart } from "@/components/dashboard/analytics/team-activity-chart";
import { activityQueryStart, buildTeamActivity } from "@/lib/team-activity";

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
  1: "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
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

  const { data: managerAssignments, error: managerAssignmentsError } =
    await supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", user.id)
      .eq("role", "manager")
      .eq("approval_status", "approved");
  if (managerAssignmentsError) {
    logQueryError("approved manager organizations", managerAssignmentsError);
    throw managerAssignmentsError;
  }

  const managerOrganizationIds = [
    ...new Set(
      (managerAssignments || []).map(
        (assignment) => assignment.organization_id,
      ),
    ),
  ];
  if (managerOrganizationIds.length === 0) redirect("/pending");

  const organizationId = managerOrganizationIds[0];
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
    activityEntriesResult,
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
      .in("organization_id", managerOrganizationIds)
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
    // Finished shifts (break time already removed) for the activity graph:
    // the last 7 days plus the 7 before, to show the trend.
    supabase
      .from("time_entries")
      .select("started_at, duration_seconds")
      .eq("organization_id", organizationId)
      .neq("approval_status", "rejected")
      .gte("started_at", activityQueryStart(new Date()))
      .limit(5000),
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
  logQueryError("team activity", activityEntriesResult.error);
  const teamActivity = buildTeamActivity(
    activityEntriesResult.data || [],
    new Date(),
  );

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

  const twelveHoursAgo = new Date(
    // eslint-disable-next-line react-hooks/purity
    Date.now() - 12 * 60 * 60 * 1000,
  ).toISOString();

  // Newest activity per member who is on shift. One query each so a busy
  // member cannot push everyone else out of a shared row limit. Events are
  // matched by member and workspace, not by shift: an event whose shift link
  // could not be verified at upload time is still the member's activity.
  const eventResults = await Promise.all(
    activeSessions.map((session) =>
      supabase
        .from("activity_events")
        .select(
          "id, user_id, session_id, event_type, window_title, app_name, recorded_at, payload",
        )
        .eq("organization_id", organizationId)
        .eq("user_id", session.user_id)
        .gte("recorded_at", twelveHoursAgo)
        .order("recorded_at", { ascending: false })
        .limit(1),
    ),
  );
  eventResults.forEach((result) => {
    logQueryError("activity events", result.error);
  });
  const eventsResult = {
    data: eventResults.flatMap((result) => result.data || []),
  };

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

  const rawEvents: ManagerActivityEvent[] = (
    (eventsResult.data || []) as Array<{
      id: string;
      user_id: string;
      session_id: string | null;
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
        memberProfilesById.get(member.user_id)?.full_name ||
        memberProfilesById.get(member.user_id)?.email.split("@")[0] ||
        "Unknown",
      email: memberProfilesById.get(member.user_id)?.email || "",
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
        currentUserRole="manager"
        completedTodaySeconds={completedTodaySeconds}
        pendingRequestCount={pendingMembers.length}
        reportUploaded={Boolean(todayReport)}
        below={<TeamActivityChart summary={teamActivity} />}
        aside={
          <>
            <div id="approvals" className="scroll-mt-20">
              <PendingApprovals
                pendingMembers={pendingMembers}
                loadError={Boolean(
                  pendingMemberRequestsResult.error ||
                    pendingProfilesResult.error,
                )}
              />
            </div>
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
