import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CheckCircle2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { getSelectedWorkspace, isJoinRequest, listOtherManagers, listPendingWorkApprovals } from "@/lib/manager-work";
import { formatHoursMinutes } from "@/lib/work-hours";
import { ApprovalActionButtons } from "@/components/dashboard/approval-action-buttons";
import { PendingApprovals, type PendingMember } from "@/components/dashboard/pending-approvals";
import { ExtensionUpdateNotice } from "./extension-update-notice";
import { getShiftSchedule } from "@/lib/shift-schedule";
import { InvitePanel } from "./invite-panel";
import { SentInvitations, type SentInvitation } from "./sent-invitations";
import { SelfApprovalNote } from "./self-approval-note";
import { TeamRoster } from "./team-roster";

interface MemberProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  username: string | null;
  approval_status: string | null;
  created_at: string;
}

export default async function TeamPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  // A manager can lead several teams, and may also be a member of one.
  const { selected } = await getSelectedWorkspace(supabase, user.id);

  if (!selected) {
    return (
      <div className="max-w-6xl space-y-6">
        <PageHeader title="Team" breadcrumbs={[{ label: "Overview", href: "/manager" }, { label: "Team" }]} />
        <Card className="border-destructive/20 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive-ink text-base">Access Restricted</CardTitle>
            <CardDescription>You do not have access to this page.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const [membersResult, manual, orgResult, invitationsResult, schedule, otherManagers] = await Promise.all([
    supabase
      .from("organization_members")
      .select("id, user_id, approval_status, created_at")
      .eq("organization_id", selected.id)
      .eq("role", "member"),
    listPendingWorkApprovals(supabase, [selected.id]),
    supabase.from("organizations").select("team_code").eq("id", selected.id).maybeSingle(),
    supabase.rpc("list_org_invitations", { p_org: selected.id }),
    getShiftSchedule(supabase, selected.id),
    listOtherManagers(supabase, selected.id, user.id),
  ]);
  const memberships = membersResult.data ?? [];
  const profilesResult = memberships.length
    ? await supabase
        .from("profiles")
        .select("id, email, full_name, username, approval_status, created_at")
        .in("id", memberships.map((m) => m.user_id as string))
    : { data: [], error: null };
  const profiles = new Map(((profilesResult.data ?? []) as MemberProfile[]).map((p) => [p.id, p]));
  const failed = Boolean(membersResult.error || profilesResult.error);

  const people = memberships
    .filter((m) => m.approval_status !== "rejected")
    .map((m) => {
      const profile = profiles.get(m.user_id as string);
      const handle = profile?.email?.split("@")[0];
      return {
        id: m.id as string,
        userId: m.user_id as string,
        fullName: profile?.full_name || handle || "Unknown",
        username: profile?.username || handle || "unknown",
        email: profile?.email || "",
        createdAt: profile?.created_at || (m.created_at as string),
        waiting: isJoinRequest(m.approval_status as string | null, profile?.approval_status),
      };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
  const requests: PendingMember[] = people.filter((p) => p.waiting);
  const roster = people
    .filter((p) => !p.waiting)
    .map(({ userId, fullName, email }) => ({ userId, name: fullName, email }));

  return (
    <div className="space-y-6">
      <PageHeader title="Team" description={`People in ${selected.name}`} />

      {(requests.length > 0 || failed) && (
        <div id="requests" className="scroll-mt-20">
          <PendingApprovals pendingMembers={requests} loadError={failed} />
        </div>
      )}

      <Panel
        id="time-requests"
        title="Manual time to review"
        description="Recorded shifts count on their own. Time added by hand counts after you approve it."
        flush
        action={
          <StatusBadge tone={manual.entries.length > 0 ? "warning" : "neutral"}>
            {manual.failed ? "–" : `${manual.entries.length} waiting`}
          </StatusBadge>
        }
      >
        {manual.failed || manual.entries.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title={manual.failed ? "Could not load manual time" : "There's nothing to review right now"}
            description={
              manual.failed ? "Refresh the page to try again." : "Time your team adds by hand shows up here."
            }
            className="py-6"
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {manual.entries.map((entry) => (
              <li
                key={entry.id}
                className="grid gap-4 px-4 py-4 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:items-center sm:px-5"
              >
                <div>
                  <p className="text-xl font-semibold tabular-nums tracking-tight text-slate-900">
                    {formatHoursMinutes(entry.durationSeconds)}
                  </p>
                  <p className="text-xs text-slate-500">{new Date(entry.startedAt).toLocaleDateString()}</p>
                </div>
                <div className="flex min-w-0 items-start gap-3">
                  <Avatar name={entry.memberName} size="sm" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/manager/members/${entry.userId}`}
                        className="text-sm font-medium text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {entry.memberName}
                      </Link>
                      <StatusBadge tone="brand">{entry.projectName}</StatusBadge>
                    </div>
                    <p className="text-sm text-slate-600">{entry.description || "No note added"}</p>
                  </div>
                </div>
                {entry.userId === user.id ? (
                  <p className="text-xs text-slate-500">Another manager has to review this.</p>
                ) : (
                  <ApprovalActionButtons entryId={entry.id} organizationId={entry.organizationId} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <TeamRoster organizationId={selected.id} members={roster} failed={failed} />
      {schedule?.enabled && otherManagers && (
        <Panel id="your-shifts" title="Your own shifts">
          <SelfApprovalNote otherManagers={otherManagers} linkToPage />
        </Panel>
      )}
      <ExtensionUpdateNotice />
      <InvitePanel organizationId={selected.id} teamCode={(orgResult.data?.team_code as string) ?? null} />
      <SentInvitations
        organizationId={selected.id}
        invitations={Array.isArray(invitationsResult.data) ? (invitationsResult.data as SentInvitation[]) : []}
      />
    </div>
  );
}
