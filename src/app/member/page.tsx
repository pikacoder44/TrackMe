import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  EmployeeDashboardClient,
  type ActivityEventItem,
} from "@/components/dashboard/employee-dashboard-client";
import { countsTowardHours } from "@/lib/work-hours";
import { TodayShiftsList } from "@/components/dashboard/today-shifts-list";
import { Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";

export default async function MemberDashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.isPendingSignup) redirect("/pending");
  if (roleData.role === "super_admin") redirect("/admin");
  if (roleData.role === "manager") {
    if (roleData.approvalStatus === "approved") redirect("/manager");
    redirect("/pending");
  } else {
    if (!roleData.organizationId) {
      return (
        <Card className="mx-auto w-full max-w-xl rounded-lg border-slate-200 bg-card ">
          <EmptyState
            icon={Users}
            title="No team yet"
            description="Ask your manager for a Team Code to get started."
          />
        </Card>
      );
    }

    if (roleData.approvalStatus !== "approved") {
      redirect("/pending");
    }

    const organizationId = roleData.organizationId;
    const now = new Date();
    const recentShiftsFrom = new Date(
      now.getTime() - 48 * 60 * 60 * 1000,
    ).toISOString();
    const [sessionResult, projectsResult, todayShiftsResult, entriesResult] =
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
        supabase
          .from("time_entries")
          .select("session_id, duration_seconds, entry_type, approval_status")
          .eq("organization_id", organizationId)
          .eq("user_id", user.id)
          .gte("started_at", recentShiftsFrom)
          .not("session_id", "is", null),
      ]);

    const activeSession = sessionResult.data as {
      id: string;
      status: "active" | "paused";
      started_at: string;
      project_id: string | null;
      notes: string | null;
      organization_id: string;
    } | null;

    const workedBySession = new Map(
      (entriesResult.data || [])
        .filter(countsTowardHours)
        .map((entry) => [entry.session_id, entry.duration_seconds]),
    );
    const todayShifts = (todayShiftsResult.data || [])
      .filter(
        (shift) =>
          new Date(shift.started_at).toDateString() === now.toDateString(),
      )
      .map((shift) => ({
        ...shift,
        worked_seconds: workedBySession.get(shift.id) ?? null,
      }));
    if (
      activeSession &&
      !todayShifts.some((shift) => shift.id === activeSession.id)
    ) {
      todayShifts.unshift({ ...activeSession, ended_at: null, worked_seconds: null });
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
        userId={user.id}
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
