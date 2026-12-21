import { createClient } from "@/lib/supabase/server";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { CheckCircle2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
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
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader title="Work approvals" />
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

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Work approvals"
        description="Review hours your team submitted for approval."
      />

      <Card
        style={{ "--i": 1 } as React.CSSProperties}
        className="animate-rise border-slate-200/80 bg-white shadow-sm"
      >
        <CardHeader className="px-6 pt-6 sm:px-8">
          <CardTitle className="text-lg font-semibold text-slate-900">
            Pending entries
          </CardTitle>
          <CardDescription className="text-slate-500">
            {pendingEntries?.length || 0} waiting for review
          </CardDescription>
        </CardHeader>
        <CardContent className="px-6 pb-6 sm:px-8">
          {!pendingEntries || pendingEntries.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title="You're all caught up"
              description="New hours from your team will show up here for review."
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendingEntries.map((entry) => {
                const project = Array.isArray(entry.project)
                  ? entry.project[0]
                  : entry.project;
                const member = Array.isArray(entry.user)
                  ? entry.user[0]
                  : entry.user;
                return (
                  <div
                    key={entry.id}
                    className="flex flex-col justify-between gap-4 py-5 text-sm sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <Avatar
                        name={
                          member?.full_name || member?.email || "Team member"
                        }
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">
                            {member?.full_name ||
                              member?.email ||
                              "Team member"}
                          </span>
                          <StatusBadge tone="brand">
                            {project?.name || "General"}
                          </StatusBadge>
                        </div>
                        <p className="text-sm text-slate-600">
                          {entry.description || "No description"}
                        </p>
                        <p className="text-xs tabular-nums text-slate-500">
                          {new Date(entry.started_at).toLocaleDateString()} ·{" "}
                          {formatSeconds(entry.duration_seconds)}
                        </p>
                      </div>
                    </div>

                    <ApprovalActionButtons
                      entryId={entry.id}
                      organizationId={entry.organization_id}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
