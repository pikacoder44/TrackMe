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
import { getSelectedWorkspace, listPendingWorkApprovals } from "@/lib/manager-work";
import { ApprovalActionButtons } from "@/components/dashboard/approval-action-buttons";

function formatSeconds(seconds: number | null) {
  if (!seconds || seconds <= 0) return "0m";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default async function ApprovalsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  // A manager can lead several teams, and may also be a member of one.
  const { selected } = await getSelectedWorkspace(supabase, user.id);
  const orgIds = selected ? [selected.id] : [];

  if (!selected) {
    return (
      <div className="max-w-6xl space-y-6">
        <PageHeader
          title="Work approvals"
          breadcrumbs={[{ label: "Team overview", href: "/manager" }, { label: "Work approvals" }]}
        />
        <Card className="border-destructive/20 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive-ink text-base">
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

  const { entries: pendingEntries, failed } = await listPendingWorkApprovals(supabase, orgIds);
  const pendingCount = pendingEntries.length;
  const pendingSeconds = pendingEntries.reduce((total, entry) => total + entry.durationSeconds, 0);

  return (
    <div className="space-y-6">
      <div className="animate-rise max-w-2xl">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Work approvals</h1>
        <p className="mt-1 text-sm text-slate-600">
          Your team members submit their recorded work hours here. Check the hours they reported and approve them if everything looks correct.
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Looking for people who want to join your team? Those requests are on the{" "}
          <Link href="/manager#approvals" className="font-medium text-slate-900 underline">team overview</Link>.
        </p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <section aria-label="Queue summary" className="lift animate-rise rounded-lg border border-slate-200 bg-card p-6">
          <p className="text-sm text-slate-500">Waiting for your review</p>
          <p className="mt-2 text-6xl font-semibold tabular-nums tracking-tight text-slate-950">{failed ? "–" : pendingCount}</p>
          <p className="mt-2 text-sm text-slate-500">
            {failed ? "Could not load" : pendingCount > 0 ? `${formatSeconds(pendingSeconds)} of work in total` : "Nothing to review"}
          </p>
          <Link
            href="/manager/analytics"
            className="mt-6 inline-flex h-10 items-center rounded-lg border border-slate-300 px-4 text-sm text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            View approved hours
          </Link>
        </section>

        <div className="min-w-0 space-y-4">
          {failed ? (
            <Card className="border-slate-200 bg-card">
              <EmptyState
                icon={CheckCircle2}
                title="Could not load work approvals"
                description="Refresh the page to try again."
              />
            </Card>
          ) : pendingCount === 0 ? (
            <Card style={{ "--i": 1 } as React.CSSProperties} className="animate-rise border-slate-200 bg-card">
              <EmptyState
                icon={CheckCircle2}
                illustration={<ClockIllustration src="/illustrations/stamp.html" className="-mb-2 h-44 w-56 border-0" />}
                title="There's nothing to review right now"
                description="When a team member submits their work hours, you'll find them here."
                action={
                  <Link
                    href="/manager#approvals"
                    className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    Check join requests
                  </Link>
                }
              />
            </Card>
          ) : (
            <>
              <div className="animate-rise rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                <p>
                  Hours appear here when a team member clocks out of a shift or adds time by hand. Check the date, times and what they worked on.
                </p>
                <ul className="mt-2 space-y-1">
                  <li><span className="font-medium text-slate-900">Approve</span>: confirms the hours are correct.</li>
                  <li>
                    <span className="font-medium text-slate-900">Decline</span>: marks the hours as &ldquo;Not approved&rdquo; in the member&apos;s work history. Declined hours do not count as approved.
                  </li>
                </ul>
                <p className="mt-2 text-slate-500">Either way, the entry leaves this list.</p>
              </div>
              <ul className="space-y-3">
                {pendingEntries.map((entry, index) => (
                  <li
                    key={entry.id}
                    style={{ "--i": index + 1 } as React.CSSProperties}
                    className="animate-rise grid gap-4 rounded-lg border border-slate-200 bg-card p-4 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:items-center sm:p-5"
                  >
                    <div>
                      <p className="text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{formatSeconds(entry.durationSeconds)}</p>
                      <p className="text-xs text-slate-500">{new Date(entry.startedAt).toLocaleDateString()}</p>
                      {entry.endedAt && (
                        <p className="text-xs text-slate-500">
                          {formatTime(entry.startedAt)} – {formatTime(entry.endedAt)}
                        </p>
                      )}
                    </div>
                    <div className="flex min-w-0 items-start gap-3">
                      <Avatar name={entry.memberName} />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/manager/members/${entry.userId}`}
                            className="font-medium text-slate-900 hover:text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {entry.memberName}
                          </Link>
                          <StatusBadge tone="brand">{entry.projectName}</StatusBadge>
                          <StatusBadge tone="neutral">{entry.source === "manual" ? "Added by hand" : "Work shift"}</StatusBadge>
                        </div>
                        <p className="text-sm text-slate-600">{entry.description || "No note added"}</p>
                      </div>
                    </div>
                    <ApprovalActionButtons entryId={entry.id} organizationId={entry.organizationId} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
