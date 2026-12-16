import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  EmployeeDashboardClient,
  type ActivityEventItem,
} from "@/components/dashboard/employee-dashboard-client";
import { TodayShiftsList } from "@/components/dashboard/today-shifts-list";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

export default async function MemberDashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.role === "super_admin") redirect("/admin");
  if (roleData.role === "manager") {
    if (roleData.approvalStatus === "approved") redirect("/manager");
    redirect("/pending");
  } else {
    const { data: membership } = await supabase
      .from("organization_members")
      .select("organization_id, approval_status")
      .eq("user_id", user.id)
      .eq("role", "member")
      .maybeSingle();

    if (!membership?.organization_id) {
      return (
        <Card>
          <CardHeader>
            <CardTitle>No team yet</CardTitle>
            <CardDescription>
              Ask your manager for a team code to get started.
            </CardDescription>
          </CardHeader>
        </Card>
      );
    }

    if (
      membership.approval_status === "pending" ||
      membership.approval_status === "rejected"
    ) {
      redirect("/pending");
    }

    const organizationId = membership.organization_id;
    const now = new Date();
    const recentShiftsFrom = new Date(
      now.getTime() - 48 * 60 * 60 * 1000,
    ).toISOString();
    const [sessionResult, projectsResult, todayShiftsResult] =
      await Promise.all([
        supabase
          .from("work_sessions")
          .select("id, status, started_at, project_id, notes, organization_id")
          .eq("organization_id", organizationId)
          .eq("user_id", user.id)
          .in("status", ["active", "paused"])
          .order("started_at", { ascending: false })
          .maybeSingle(),
        supabase
          .from("projects")
          .select("id, name")
          .eq("organization_id", organizationId)
          .eq("is_active", true)
          .order("name"),
        supabase
          .from("work_sessions")
          .select("id, status, started_at, ended_at")
          .eq("organization_id", organizationId)
          .eq("user_id", user.id)
          .gte("started_at", recentShiftsFrom)
          .order("started_at", { ascending: false })
          .limit(20),
      ]);

    const activeSession = sessionResult.data as {
      id: string;
      status: "active" | "paused";
      started_at: string;
      project_id: string | null;
      notes: string | null;
      organization_id: string;
    } | null;

    const todayShifts = (todayShiftsResult.data || []).filter(
      (shift) =>
        new Date(shift.started_at).toDateString() === now.toDateString(),
    );
    if (
      activeSession &&
      !todayShifts.some((shift) => shift.id === activeSession.id)
    ) {
      todayShifts.unshift({ ...activeSession, ended_at: null });
    }

    const eventsResult = activeSession
      ? await supabase
          .from("activity_events")
          .select(
            "id, session_id, event_type, window_title, app_name, recorded_at",
          )
          .eq("organization_id", organizationId)
          .eq("session_id", activeSession.id)
          .eq("user_id", user.id)
          .order("recorded_at", { ascending: false })
          .limit(100)
      : { data: [] };

    return (
      <EmployeeDashboardClient
        organizationId={organizationId}
        activeSession={activeSession}
        projects={projectsResult.data || []}
        initialEvents={(eventsResult.data || []) as ActivityEventItem[]}
      >
        <TodayShiftsList shifts={todayShifts} />
      </EmployeeDashboardClient>
    );
  }

  return null;
}
