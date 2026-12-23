import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  buildAdminTeamOverview,
  type AdminManagerProfile,
  type AdminManagerMembership,
  type AdminDailyReport,
  type AdminManagerNotification,
} from "@/lib/admin-dashboard";
import { AdminDashboardClient } from "./admin-dashboard-client";
import { getCandidateManagers } from "./actions";
import { listScheduleRequests } from "@/lib/schedule-requests";
import { ScheduleRequests } from "@/components/dashboard/schedule-requests";

export default async function AdminDashboardPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { role } = await resolveUserSystemRole(supabase, user);
  if (role !== "super_admin") {
    redirect("/dashboard");
  }

  const adminClient = createAdminClient();
  const db = adminClient || supabase;

  const todayStr = new Date().toISOString().slice(0, 10);
  const todayStart = new Date(`${todayStr}T00:00:00.000Z`).toISOString();
  const tomorrowStart = new Date(
    Date.parse(todayStart) + 24 * 60 * 60 * 1000,
  ).toISOString();

  const [
    orgsResult,
    membersResult,
    reportsResult,
    noticesResult,
    candidateManagers,
    pendingManagersResult,
  ] = await Promise.all([
    db
      .from("organizations")
      .select("id, name, slug, team_code, color, created_at")
      .order("name"),
    db
      .from("organization_members")
      .select("id, organization_id, user_id, role, approval_status")
      .eq("role", "manager")
      .eq("approval_status", "approved"),
    db
      .from("daily_reports")
      .select(
        "id, organization_id, manager_id, file_url, file_name, report_date, created_at",
      )
      .eq("report_date", todayStr),
    db
      .from("manager_notifications")
      .select("id, manager_id, organization_id, notified_at, reminder_level")
      .gte("notified_at", todayStart)
      .lt("notified_at", tomorrowStart)
      .order("notified_at", { ascending: false }),
    getCandidateManagers(),
    // Pending self-registered managers awaiting approval
    db
      .from("profiles")
      .select("id, full_name, username, email, created_at")
      .eq("role", "manager")
      .or("approval_status.eq.pending,is_pending_signup.eq.true")
      .order("created_at", { ascending: false }),
  ]);

  const rawOrgs = orgsResult.data || [];
  const rawMembers =
    (membersResult.data as unknown as AdminManagerMembership[]) || [];
  const rawReports = (reportsResult.data as AdminDailyReport[]) || [];
  const rawNotices = (noticesResult.data as AdminManagerNotification[]) || [];
  const approvedProfiles: AdminManagerProfile[] = candidateManagers.map(
    (manager) => ({
      id: manager.id,
      full_name: manager.fullName,
      username: manager.username,
      email: manager.email,
      role: "manager",
      approval_status: "approved",
    }),
  );

  const pendingManagers = (pendingManagersResult.data || []).map((p) => ({
    id: p.id,
    fullName:
      (p.full_name as string | null) ||
      (p.username as string | null) ||
      (p.email as string).split("@")[0],
    username:
      (p.username as string | null) || (p.email as string).split("@")[0],
    email: p.email as string,
    createdAt: p.created_at as string,
  }));

  const teams = rawOrgs.map((org) => {
    const team = buildAdminTeamOverview(
      org,
      rawMembers,
      approvedProfiles,
      rawReports,
      rawNotices,
    );
    return {
      ...team,
      managers: team.managers.map((manager) => ({
        ...manager,
        reminderCount: rawNotices.filter(
          (notice) => notice.manager_id === manager.userId,
        ).length,
      })),
    };
  });

  // Read as the signed-in super admin, not with the service role.
  // Names come from the manager list: row security hides profiles from this session.
  const scheduleRequests = (await listScheduleRequests(supabase)).map((request) => ({
    ...request,
    requesterName:
      candidateManagers.find((m) => m.id === request.requestedBy)?.fullName ?? request.requesterName,
  }));

  return (
    <div className="space-y-6">
      <ScheduleRequests
        requests={scheduleRequests}
        userId={user.id}
        teamNames={Object.fromEntries(rawOrgs.map((org) => [org.id, org.name]))}
      />
      <AdminDashboardClient
        teams={teams}
        candidateManagers={candidateManagers}
        pendingManagers={pendingManagers}
      />
    </div>
  );
}
