import { createClient } from "@/lib/supabase/server";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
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

  const { data: memberships } = await supabase
    .from("organization_members")
    .select("organization_id, role, approval_status")
    .eq("user_id", user.id);

  const membership = memberships?.[0];
  const orgId = membership?.organization_id;
  const isManager =
    membership?.role === "manager" && membership.approval_status === "approved";

  if (!isManager) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Work approvals
          </h1>
        </div>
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
      description,
      duration_seconds,
      started_at,
      ended_at,
      approval_status,
      project:projects(name),
      user:profiles(full_name, email)
    `,
    )
    .eq("organization_id", orgId!)
    .eq("approval_status", "pending")
    .order("started_at", { ascending: false });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Work approvals
        </h1>
      </div>

      <Card className="border-slate-200/80 bg-white shadow-sm">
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
            <p className="text-sm text-muted-foreground py-6 text-center">
              Nothing to review.
            </p>
          ) : (
            <div className="divide-y">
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
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-900">
                          {member?.full_name || member?.email || "Team member"}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                          {project?.name || "General"}
                        </span>
                      </div>
                      <p className="text-sm text-slate-600">
                        {entry.description || "No description"}
                      </p>
                      <p className="text-xs tabular-nums text-slate-500">
                        {new Date(entry.started_at).toLocaleDateString()} ·
                        {formatSeconds(entry.duration_seconds)}
                      </p>
                    </div>

                    <ApprovalActionButtons
                      entryId={entry.id}
                      organizationId={orgId!}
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
