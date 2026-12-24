import { deriveLiveStatus, freshnessMs, pickLatestTicks } from "@/lib/live-status";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getRequestRole, getRequestSession, getRequestWorkspace } from "@/lib/request-session";
import { allRows } from "@/lib/supabase/all-rows";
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
import { listOtherManagers } from "@/lib/manager-work";
import { getShiftSchedule } from "@/lib/shift-schedule";
import { getMemberRecords } from "@/lib/work-records";
import { parseRange, todayIn } from "@/lib/work-hours";
import { UUID } from "@/lib/attendance";
import { PageHeader } from "@/components/ui/page-header";
import { MemberRecords } from "./member-records";
import { SelfApprovalNote } from "../self-approval-note";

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
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ from?: string; to?: string; range?: string }>;
}) {
  const { id: employeeId } = await params;
  const { supabase, user } = await getRequestSession();

  if (!user) redirect("/login");

  const [roleData, { selected }] = await Promise.all([
    getRequestRole(),
    getRequestWorkspace(),
  ]);
  if (!roleData) redirect("/login");
  if (roleData.role !== "manager" || roleData.approvalStatus !== "approved") {
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  }

  // Same team as every other manager page: the one chosen in the top bar.
  if (!selected) redirect("/pending");

  const orgId = selected.id;
  const orgName = selected.name;

  // One reading of the server clock for the whole page.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const asOf = new Date(nowMs).toISOString();
  const query = await searchParams;
  const own = employeeId === user.id;
  const loadRecords = async () => {
    const schedule = await getShiftSchedule(supabase, orgId);
    const timeZone = schedule?.timezone ?? "UTC";
    const range = parseRange(query, todayIn(timeZone, new Date(nowMs)));
    const [records, otherManagers] = await Promise.all([
      getMemberRecords(supabase, orgId, employeeId, range, timeZone),
      own ? listOtherManagers(supabase, orgId, user.id) : null,
    ]);
    return { schedule, timeZone, range, records, otherManagers };
  };

  const twelveHoursAgo = new Date(nowMs - 12 * 60 * 60 * 1000).toISOString();
  // Asked together; row security answers each one only for this manager's team.
  const [{ data: targetMemberData }, loaded, sessionResult, eventsResult] = await Promise.all([
    supabase
      .from("organization_members")
      .select("organization_id, user_id, role, profile:profiles(full_name, email)")
      .eq("organization_id", orgId)
      .eq("user_id", employeeId)
      .maybeSingle(),
    loadRecords(),
    supabase
      .from("work_sessions")
      .select("id, user_id, status, started_at")
      .eq("organization_id", orgId)
      .eq("user_id", employeeId)
      .in("status", ["active", "paused"])
      .maybeSingle(),
    // Ticks every 30 s plus tab changes pass 1000 rows within one long shift.
    allRows((from, to) =>
      supabase
        .from("activity_events")
        .select(
          "id, user_id, session_id, event_type, window_title, app_name, recorded_at, payload",
        )
        .eq("organization_id", orgId)
        .eq("user_id", employeeId)
        .gte("recorded_at", twelveHoursAgo)
        .order("recorded_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  ]);
  const targetMember = targetMemberData as unknown as
    | (MemberWithProfile & { organization_id: string })
    | null;
  const records = (
    <MemberRecords
      {...loaded.records}
      organizationId={orgId}
      userId={employeeId}
      range={loaded.range}
      timeZone={loaded.timeZone}
      scheduleOn={loaded.schedule?.enabled === true && Boolean(targetMember)}
      asOf={asOf}
      own={own}
      selfApproval={loaded.otherManagers && <SelfApprovalNote otherManagers={loaded.otherManagers} />}
    />
  );

  // Someone removed from this team: their records stay readable here.
  if (!targetMember && UUID.test(employeeId)) {
    const { data: removed } = await supabase
      .from("attendance_audit")
      .select("detail")
      .eq("organization_id", orgId)
      .eq("user_id", employeeId)
      .eq("operation", "member_removed")
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (removed) {
      const name = (removed.detail as { name?: string } | null)?.name || "Former member";
      return (
        <div className="space-y-6 pb-12">
          <PageHeader
            title={name}
            description={`No longer in ${orgName}. Their work history is kept.`}
            breadcrumbs={[{ label: "Team", href: "/manager/members" }, { label: name }]}
          />
          {records}
        </div>
      );
    }
  }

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
            <Link href="/manager/members">
              <Button variant="outline" className="gap-2">
                <ArrowLeft className="size-4" />
                Back to Team
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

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

  const reporting = status === "working" || status === "idle";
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
    lastWindow: (reporting && tick?.windowTitle) || null,
    lastApp: (reporting && tick?.appName) || null,
  };

  return (
    <EmployeeDetailClient
      employee={employee}
      asOf={asOf}
      freshSeconds={freshnessMs() / 1000}
      rawEvents={rawEvents}
      organizationId={orgId}
      organizationName={orgName}
    >
      {records}
    </EmployeeDetailClient>
  );
}
