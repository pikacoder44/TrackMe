import { createClient } from "@/lib/supabase/server";
import { Card, CardContent } from "@/components/ui/card";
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

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Work history
        </h1>
        <div className="flex flex-wrap items-center gap-2">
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
        </div>
      </div>

      <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
        <CardContent className="p-0">
          {!timeEntries || timeEntries.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-slate-500">
              No work history yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-160 text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-4" scope="col">
                      Date
                    </th>
                    <th className="px-6 py-4" scope="col">
                      Start–End
                    </th>
                    <th className="px-6 py-4 text-right" scope="col">
                      Total hours
                    </th>
                    <th className="px-6 py-4" scope="col">
                      Work
                    </th>
                    <th className="px-6 py-4" scope="col">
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
                      <tr key={entry.id} className="hover:bg-slate-50/70">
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
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                            {statusLabel}
                          </span>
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
