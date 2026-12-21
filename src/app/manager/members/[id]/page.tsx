import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { EmployeeDetailClient } from "./employee-detail-client";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import type {
  EmployeeStatus,
  ManagerActivityEvent,
} from "@/app/manager/dashboard-client";
import { resolveUserSystemRole } from "@/lib/auth-rbac";

interface MemberWithProfile {
  user_id: string;
  role: string;
  profile: { full_name: string | null; email: string } | null;
}

interface WorkSession {
  id: string;
  user_id: string;
  status: string;
  started_at: string;
}

export default async function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: employeeId } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.role !== "manager" || roleData.approvalStatus !== "approved") {
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  }

  // A manager can lead several teams: look for the member in all of them.
  const { data: assignments } = await supabase
    .from("organization_members")
    .select("organization_id, organization:organizations(id, name)")
    .eq("user_id", user.id)
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .order("created_at");

  if (!assignments || assignments.length === 0) redirect("/pending");

  const { data: targetMemberData } = await supabase
    .from("organization_members")
    .select("organization_id, user_id, role, profile:profiles(full_name, email)")
    .in(
      "organization_id",
      assignments.map((a) => a.organization_id),
    )
    .eq("user_id", employeeId)
    .order("created_at")
    .limit(1)
    .maybeSingle();

  const targetMember = targetMemberData as unknown as
    | (MemberWithProfile & { organization_id: string })
    | null;

  const orgId = targetMember?.organization_id ?? assignments[0].organization_id;
  const orgName =
    (
      assignments.find((a) => a.organization_id === orgId)?.organization as
        | unknown as { id: string; name: string }
        | null
    )?.name ?? "Team";

  if (!targetMember) {
    return (
      <div className="max-w-4xl mx-auto py-12 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Member not found</CardTitle>
            <CardDescription>
              This team member could not be found.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/manager">
              <Button variant="outline" className="gap-2">
                <ArrowLeft className="w-4 h-4" />
                Back to Team Overview
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const twelveHoursAgo = new Date(
    // eslint-disable-next-line react-hooks/purity
    Date.now() - 12 * 60 * 60 * 1000,
  ).toISOString();

  const [sessionResult, eventsResult] = await Promise.all([
    supabase
      .from("work_sessions")
      .select("id, user_id, status, started_at")
      .eq("organization_id", orgId)
      .eq("user_id", employeeId)
      .in("status", ["active", "paused"])
      .maybeSingle(),
    supabase
      .from("activity_events")
      .select(
        "id, user_id, session_id, event_type, window_title, app_name, recorded_at, payload",
      )
      .eq("organization_id", orgId)
      .eq("user_id", employeeId)
      .gte("recorded_at", twelveHoursAgo)
      .order("recorded_at", { ascending: false }),
  ]);

  const activeSession = sessionResult.data as WorkSession | null;

  const rawEvents: ManagerActivityEvent[] = (eventsResult.data ?? []).map(
    (e: {
      id: string;
      user_id: string;
      session_id: string;
      event_type: string;
      window_title: string | null;
      app_name: string | null;
      recorded_at: string;
      payload: Record<string, unknown> | null;
    }) => {
      const payload =
        typeof e.payload === "object" && e.payload !== null ? e.payload : {};
      const appName =
        e.app_name || (payload.app_name as string) || "Web Browser";
      const windowTitle =
        e.window_title || (payload.window_title as string) || null;
      return {
        id: e.id,
        userId: e.user_id,
        sessionId: e.session_id,
        eventType: e.event_type,
        windowTitle,
        appName,
        recordedAt: e.recorded_at,
      };
    },
  );

  const latestEvent = rawEvents[0] || null;
  const status = activeSession
    ? activeSession.status === "paused"
      ? "paused"
      : "active"
    : "offline";

  const employee: EmployeeStatus = {
    userId: targetMember.user_id,
    name:
      targetMember.profile?.full_name ??
      targetMember.profile?.email?.split("@")[0] ??
      "Unknown",
    email: targetMember.profile?.email ?? "",
    role: targetMember.role,
    status,
    sessionId: activeSession?.id ?? null,
    startedAt: activeSession?.started_at ?? null,
    lastWindow: latestEvent?.windowTitle ?? null,
    lastApp: latestEvent?.appName ?? null,
  };

  return (
    <EmployeeDetailClient
      employee={employee}
      rawEvents={rawEvents}
      organizationId={orgId}
      organizationName={orgName}
    />
  );
}
