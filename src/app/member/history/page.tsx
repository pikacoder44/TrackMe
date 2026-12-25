import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { LinkLabel } from "@/components/ui/pending";
import { HISTORY_PAGE_ROWS, historyPage, ownEntries } from "@/lib/history";
import { getRequestSession } from "@/lib/request-session";
import { allRows } from "@/lib/supabase/all-rows";
import { History } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { countsTowardHours, describeEntry, formatHoursMinutes } from "@/lib/work-hours";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ManualTimeDialog } from "@/components/dashboard/manual-time-dialog";
import { ExportCsvButton } from "@/components/dashboard/export-csv-button";
import { exportMyHistoryAction } from "./actions";

function formatClockTime(value: string | null) {
  if (!value) return "In progress";
  return new Date(value).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function TimesheetsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { supabase, user } = await getRequestSession();
  if (!user) return null;

  const page = historyPage((await searchParams).page);
  const from = (page - 1) * HISTORY_PAGE_ROWS;
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - 6);
  weekStart.setHours(0, 0, 0, 0);

  const loadProjects = async () => {
    const { data } = await supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", user.id);
    const currentOrg = data?.[0]?.organization_id;
    if (!currentOrg) return { currentOrg, projects: [] };
    const { data: projects } = await supabase
      .from("projects")
      .select("id, name")
      .eq("organization_id", currentOrg)
      .eq("is_active", true);
    return { currentOrg, projects: projects || [] };
  };

  const [{ currentOrg, projects }, entriesResult, weekResult, waitingResult] = await Promise.all([
    loadProjects(),
    // One row more than is shown says whether there is an older page.
    ownEntries(supabase, user.id, from, from + HISTORY_PAGE_ROWS),
    // The week is its own question, so it is the same on every page.
    allRows((first, last) =>
      supabase
        .from("time_entries")
        .select("id, started_at, duration_seconds, entry_type, approval_status")
        .eq("user_id", user.id)
        .gte("started_at", weekStart.toISOString())
        .order("started_at", { ascending: false })
        .order("id")
        .range(first, last),
    ),
    supabase
      .from("time_entries")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("entry_type", "manual")
      .eq("approval_status", "pending"),
  ]);

  const timeEntries = (entriesResult.data ?? []).slice(0, HISTORY_PAGE_ROWS);
  const hasOlder = (entriesResult.data?.length ?? 0) > HISTORY_PAGE_ROWS;
  // An old link past the last page.
  if (page > 1 && timeEntries.length === 0) redirect("/member/history");

  const waiting = waitingResult.count ?? 0;
  const weekEntries = weekResult.data.filter((entry) => countsTowardHours(entry));
  const weekSeconds = weekEntries.reduce(
    (total, entry) => total + (entry.duration_seconds || 0),
    0,
  );
  const workedDays = new Set(
    weekEntries.map((entry) => new Date(entry.started_at).toDateString()),
  ).size;

  const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    const key = d.toDateString();
    const seconds = weekEntries
      .filter((entry) => new Date(entry.started_at).toDateString() === key)
      .reduce((total, entry) => total + (entry.duration_seconds || 0), 0);
    return { label: dayLabels[d.getDay()], seconds, today: i === 6 };
  });
  const maxDay = Math.max(...week.map((d) => d.seconds), 1);

  return (
    <div className="space-y-6">
      <div className="animate-rise flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Work history</h1>
          <p className="mt-1 text-sm text-slate-500">Your past shifts and hours</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportCsvButton
            load={timeEntries.length > 0 ? exportMyHistoryAction : undefined}
            filename="my-timesheets.csv"
          />
          {currentOrg && <ManualTimeDialog organizationId={currentOrg} projects={projects} />}
        </div>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[20rem_minmax(0,1fr)]">
        <section
          aria-label="Last 7 days"
          className="lift animate-rise rounded-lg border border-slate-200 bg-card p-6"
        >
          <p className="text-sm text-slate-500">Last 7 days</p>
          <p className="mt-2 text-4xl font-semibold tabular-nums tracking-tight text-slate-950">
            {formatHoursMinutes(weekSeconds)}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {workedDays > 0
              ? `Across ${workedDays} ${workedDays === 1 ? "day" : "days"}`
              : "No shifts yet this week"}
          </p>
          <div role="img" aria-label={week.map((d) => `${d.label} ${formatHoursMinutes(d.seconds)}`).join(", ")} className="mt-6 flex h-28 items-end gap-2">
            {week.map((d, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-2">
                <div className="flex h-20 w-full items-end">
                  <div
                    className={`w-full rounded-sm ${d.today ? "bg-primary" : "bg-slate-400"}`}
                    style={{ height: `${Math.max((d.seconds / maxDay) * 100, d.seconds > 0 ? 6 : 2)}%`, opacity: d.seconds > 0 ? 1 : 0.35 }}
                  />
                </div>
                <span className="text-xs text-slate-500">{d.label}</span>
              </div>
            ))}
          </div>
          <dl className="mt-6 divide-y divide-slate-200 border-t border-slate-200 text-sm">
            <div className="flex items-center justify-between py-3">
              <dt className="text-slate-500">Daily average</dt>
              <dd className="font-medium tabular-nums text-slate-900">
                {formatHoursMinutes(workedDays > 0 ? Math.round(weekSeconds / workedDays) : 0)}
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-slate-500">Manual time waiting for review</dt>
              <dd className="font-medium tabular-nums text-slate-900">{waiting}</dd>
            </div>
          </dl>
        </section>

      <Card
        style={{ "--i": 4 } as React.CSSProperties}
        className="animate-rise gap-0 overflow-hidden rounded-lg border-slate-200 bg-card py-0"
      >
        <CardContent className="p-0">
          {timeEntries.length === 0 ? (
            <EmptyState
              icon={History}
              title="No work history yet"
              description="Your shifts show up here after you clock out."
            />
          ) : (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Work history table">
              <table className="w-full min-w-160 text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3.5" scope="col">
                      Date
                    </th>
                    <th className="px-6 py-3.5" scope="col">
                      Start to end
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
                    const status = describeEntry(entry);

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
                          {formatHoursMinutes(entry.duration_seconds)}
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
                          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {(page > 1 || hasOlder) && (
            <nav
              aria-label="Work history pages"
              className="flex items-center justify-between gap-3 border-t border-slate-200 px-6 py-3"
            >
              {page > 1 ? (
                <Link
                  href={page === 2 ? "/member/history" : `/member/history?page=${page - 1}`}
                  prefetch={false}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <LinkLabel>Newer</LinkLabel>
                </Link>
              ) : (
                <span />
              )}
              <span className="text-sm text-slate-500">Page {page}</span>
              {hasOlder ? (
                <Link
                  href={`/member/history?page=${page + 1}`}
                  prefetch={false}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <LinkLabel>Older</LinkLabel>
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
