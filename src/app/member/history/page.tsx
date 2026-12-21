import { createClient } from "@/lib/supabase/server";
import { CalendarDays, CheckCircle2, Clock, History } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ManualTimeDialog } from "@/components/dashboard/manual-time-dialog";
import {
  ExportCsvButton,
  CSVEntry,
} from "@/components/dashboard/export-csv-button";

function formatSeconds(seconds: number | null) {
  if (!seconds || seconds <= 0) return "0m";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatClockTime(value: string | null) {
  if (!value) return "In progress";
  return new Date(value).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function TimesheetsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const [membershipsResult, timeEntriesResult] = await Promise.all([
    supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", user.id),
    supabase
      .from("time_entries")
      .select(
        "id, started_at, ended_at, duration_seconds, entry_type, approval_status, description, project:projects(name)",
      )
      .eq("user_id", user.id)
      .order("started_at", { ascending: false }),
  ]);

  const currentOrg = membershipsResult.data?.[0]?.organization_id;
  const timeEntries = timeEntriesResult.data;

  const { data: projects } = currentOrg
    ? await supabase
        .from("projects")
        .select("id, name")
        .eq("organization_id", currentOrg)
        .eq("is_active", true)
    : { data: [] };

  const csvExportEntries: CSVEntry[] = (timeEntries || []).map((e) => {
    const proj = Array.isArray(e.project) ? e.project[0] : e.project;
    return {
      id: e.id,
      description: e.description,
      project_name: proj?.name || "General",
      duration_seconds: e.duration_seconds,
      started_at: e.started_at,
      ended_at: e.ended_at,
      approval_status: e.approval_status,
    };
  });

  const allEntries = timeEntries || [];
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - 6);
  weekStart.setHours(0, 0, 0, 0);
  const weekEntries = allEntries.filter(
    (entry) => new Date(entry.started_at) >= weekStart,
  );
  const weekSeconds = weekEntries.reduce(
    (total, entry) => total + (entry.duration_seconds || 0),
    0,
  );
  const workedDays = new Set(
    weekEntries.map((entry) => new Date(entry.started_at).toDateString()),
  ).size;
  const needsReview = allEntries.filter(
    (entry) => entry.approval_status === "pending",
  ).length;

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Work history"
        description="Your past shifts and hours."
        breadcrumbs={[{ label: "My shift", href: "/member" }, { label: "Work history" }]}
        actions={
          <>
            <ExportCsvButton
              entries={csvExportEntries}
              filename="my-timesheets.csv"
            />
            {currentOrg && (
              <ManualTimeDialog
                organizationId={currentOrg}
                projects={projects || []}
              />
            )}
          </>
        }
      />

      <section
        aria-label="Last 7 days"
        className="grid gap-4 sm:grid-cols-3"
      >
        <StatCard
          index={1}
          icon={Clock}
          label="Last 7 days"
          value={formatSeconds(weekSeconds)}
          hint={
            workedDays > 0
              ? `Across ${workedDays} ${workedDays === 1 ? "day" : "days"}`
              : "No shifts yet this week"
          }
        />
        <StatCard
          index={2}
          icon={CalendarDays}
          tone="success"
          label="Daily average"
          value={formatSeconds(
            workedDays > 0 ? Math.round(weekSeconds / workedDays) : 0,
          )}
          hint="On days you worked"
        />
        <StatCard
          index={3}
          icon={CheckCircle2}
          tone={needsReview > 0 ? "warning" : "neutral"}
          label="Needs review"
          value={needsReview}
          hint={needsReview > 0 ? "Waiting on your manager" : "All caught up"}
        />
      </section>

      <Card
        style={{ "--i": 4 } as React.CSSProperties}
        className="animate-rise rounded-xl border-slate-200/80 bg-white shadow-sm"
      >
        <CardContent className="p-0">
          {!timeEntries || timeEntries.length === 0 ? (
            <EmptyState
              icon={History}
              title="No work history yet"
              description="Your shifts show up here after you clock out."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-160 text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3.5" scope="col">
                      Date
                    </th>
                    <th className="px-6 py-3.5" scope="col">
                      Start–End
                    </th>
                    <th className="px-6 py-3.5 text-right" scope="col">
                      Total hours
                    </th>
                    <th className="px-6 py-3.5" scope="col">
                      Work
                    </th>
                    <th className="px-6 py-3.5" scope="col">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {timeEntries.map((entry) => {
                    const project = Array.isArray(entry.project)
                      ? entry.project[0]
                      : entry.project;
                    const statusLabel =
                      entry.approval_status === "approved"
                        ? "Approved"
                        : entry.approval_status === "rejected"
                          ? "Not approved"
                          : "Needs review";

                    return (
                      <tr key={entry.id} className="transition-colors hover:bg-slate-50/80">
                        <td className="whitespace-nowrap px-6 py-4 text-slate-600">
                          {new Date(entry.started_at).toLocaleDateString()}
                        </td>
                        <td className="whitespace-nowrap px-6 py-4 tabular-nums text-slate-700">
                          {formatClockTime(entry.started_at)}
                          <span className="px-2 text-slate-400">–</span>
                          {formatClockTime(entry.ended_at)}
                        </td>
                        <td className="whitespace-nowrap px-6 py-4 text-right font-medium tabular-nums text-slate-900">
                          {formatSeconds(entry.duration_seconds)}
                        </td>
                        <td className="max-w-xs px-6 py-4">
                          <p className="truncate font-medium text-slate-800">
                            {entry.description || project?.name || "Work shift"}
                          </p>
                          {entry.description && project?.name && (
                            <p className="mt-0.5 truncate text-xs text-slate-500">
                              {project.name}
                            </p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-6 py-4">
                          <StatusBadge
                            tone={
                              entry.approval_status === "approved"
                                ? "success"
                                : entry.approval_status === "rejected"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {statusLabel}
                          </StatusBadge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
