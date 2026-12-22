import { deriveLiveStatus, freshnessMs, pickLatestTicks } from "@/lib/live-status";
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
import { getSelectedWorkspace } from "@/lib/manager-work";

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

  // Same team as every other manager page: the one chosen in the top bar.
  const { selected } = await getSelectedWorkspace(supabase, user.id);
  if (!selected) redirect("/pending");

  const { data: targetMemberData } = await supabase
    .from("organization_members")
    .select("organization_id, user_id, role, profile:profiles(full_name, email)")
    .eq("organization_id", selected.id)
    .eq("user_id", employeeId)
    .maybeSingle();

  const targetMember = targetMemberData as unknown as
    | (MemberWithProfile & { organization_id: string })
    | null;

  const orgId = selected.id;
  const orgName = selected.name;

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
                <ArrowLeft className="size-4" />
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
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const startedAt = activeSession?.started_at ?? null;
  const tick = startedAt
    ? pickLatestTicks(
        rawEvents.map((e) => ({
          user_id: e.userId,
          event_type: e.eventType,
          window_title: e.windowTitle,
          app_name: e.appName,
          recorded_at: e.recordedAt,
        })),
        new Map([[employeeId, startedAt]]),
        nowMs,
      ).get(employeeId)
    : undefined;
  const live = {
    sessionStatus: activeSession
      ? activeSession.status === "paused"
        ? "paused"
        : "active"
      : null,
    sessionStartedAt: startedAt,
    lastTickType: tick?.tickType ?? null,
    lastActivityAt: tick?.recordedAt ?? null,
  } as const;
  const status = deriveLiveStatus(live, nowMs, freshnessMs());

  const employee: EmployeeStatus = {
    userId: targetMember.user_id,
    name:
      targetMember.profile?.full_name ??
      targetMember.profile?.email?.split("@")[0] ??
      "Unknown",
    email: targetMember.profile?.email ?? "",
    role: targetMember.role,
    status,
    live,
    sessionId: activeSession?.id ?? null,
    startedAt: activeSession?.started_at ?? null,
    lastWindow: latestEvent?.windowTitle ?? null,
    lastApp: latestEvent?.appName ?? null,
  };

  return (
    <EmployeeDetailClient
      employee={employee}
      asOf={new Date(nowMs).toISOString()}
      freshSeconds={freshnessMs() / 1000}
      rawEvents={rawEvents}
      organizationId={orgId}
      organizationName={orgName}
    />
  );
}
