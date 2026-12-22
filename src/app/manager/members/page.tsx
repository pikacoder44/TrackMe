import { createClient } from "@/lib/supabase/server";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { CheckCircle2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { ClockIllustration } from "@/components/ui/clock-illustration";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import Link from "next/link";
import { ApprovalActionButtons } from "@/components/dashboard/approval-action-buttons";

function formatSeconds(seconds: number | null) {
  if (!seconds || seconds <= 0) return "0m";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export default async function ApprovalsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  // A manager can lead several teams, and may also be a member of one.
  const { data: assignments } = await supabase
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", user.id)
    .eq("role", "manager")
    .eq("approval_status", "approved");

  const orgIds = [...new Set((assignments ?? []).map((a) => a.organization_id))];
  const isManager = orgIds.length > 0;

  if (!isManager) {
    return (
      <div className="max-w-6xl space-y-6">
        <PageHeader
          title="Work approvals"
          breadcrumbs={[{ label: "Team overview", href: "/manager" }, { label: "Approvals" }]}
        />
        <Card className="border-destructive/20 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive text-base">
              Access Restricted
            </CardTitle>
            <CardDescription>
              You do not have access to this page.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const { data: pendingEntries } = await supabase
    .from("time_entries")
    .select(
      `
      id,
      organization_id,
      user_id,
      description,
      duration_seconds,
      started_at,
      ended_at,
      approval_status,
      project:projects(name),
      user:profiles(full_name, email)
    `,
    )
    .in("organization_id", orgIds)
    .eq("approval_status", "pending")
    .order("started_at", { ascending: false });

  const pendingCount = pendingEntries?.length || 0;
  const pendingSeconds = (pendingEntries || []).reduce((total, entry) => total + (entry.duration_seconds || 0), 0);

  return (
    <div className="space-y-6">
      <div className="animate-rise">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Work approvals</h1>
        <p className="mt-1 text-sm text-slate-500">Review hours your team submitted for approval</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <section aria-label="Queue summary" className="rail animate-rise rounded-2xl border border-slate-200 p-6">
          <p className="text-sm text-slate-500">Waiting for review</p>
          <p className="mt-2 text-6xl font-semibold tabular-nums tracking-tight text-slate-950">{pendingCount}</p>
          <p className="mt-2 text-sm text-slate-500">
            {pendingCount > 0 ? `${formatSeconds(pendingSeconds)} to approve` : "Nothing to approve"}
          </p>
          <Link
            href="/manager/analytics"
            className="mt-6 inline-flex h-10 items-center rounded-lg border border-slate-300 px-4 text-sm text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            View team activity
          </Link>
        </section>

        <div className="min-w-0">
          {pendingCount === 0 ? (
            <Card style={{ "--i": 1 } as React.CSSProperties} className="animate-rise border-slate-200 bg-card">
              <EmptyState
                icon={CheckCircle2}
                illustration={<ClockIllustration src="/illustrations/stamp.html" className="-mb-2 h-44 w-56 border-0" />}
                title="You're all caught up"
                description="New hours from your team will show up here for review."
                action={
                  <Link
                    href="/manager"
                    className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    Back to team overview
                  </Link>
                }
              />
            </Card>
          ) : (
            <ul className="space-y-3">
              {(pendingEntries || []).map((entry, index) => {
                const project = Array.isArray(entry.project) ? entry.project[0] : entry.project;
                const member = Array.isArray(entry.user) ? entry.user[0] : entry.user;
                return (
                  <li
                    key={entry.id}
                    style={{ "--i": index + 1 } as React.CSSProperties}
                    className="animate-rise grid gap-4 rounded-xl border border-slate-200 bg-card p-4 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:items-center sm:p-5"
                  >
                    <div>
                      <p className="text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{formatSeconds(entry.duration_seconds)}</p>
                      <p className="text-xs text-slate-500">{new Date(entry.started_at).toLocaleDateString()}</p>
                    </div>
                    <div className="flex min-w-0 items-start gap-3">
                      <Avatar name={member?.full_name || member?.email || "Team member"} />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/manager/members/${entry.user_id}`}
                            className="font-medium text-slate-900 hover:text-indigo-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                          >
                            {member?.full_name || member?.email || "Team member"}
                          </Link>
                          <StatusBadge tone="brand">{project?.name || "General"}</StatusBadge>
                        </div>
                        <p className="text-sm text-slate-600">{entry.description || "No description"}</p>
                      </div>
                    </div>
                    <ApprovalActionButtons entryId={entry.id} organizationId={entry.organization_id} />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
