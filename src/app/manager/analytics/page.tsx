import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { getSelectedWorkspace, countPendingWorkApprovals } from "@/lib/manager-work";
import { Card } from "@/components/ui/card";
import type { ProjectMetric } from "@/components/dashboard/analytics/project-chart";
import {
  WeeklyChart,
  DailyMetric,
} from "@/components/dashboard/analytics/weekly-chart";
import { ClipboardCheck, Users } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import {
  ExportCsvButton,
  CSVEntry,
} from "@/components/dashboard/export-csv-button";

const RANGES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
] as const;

// Which entries the page, charts and CSV cover. Approved is the default so
// totals only count hours a manager has confirmed.
const SHOWS = [
  { key: "approved", label: "Approved", total: "hours approved" },
  { key: "pending", label: "Waiting", total: "hours waiting for approval" },
  { key: "rejected", label: "Not approved", total: "hours not approved" },
  { key: "all", label: "All", total: "hours submitted (all statuses)" },
] as const;

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams?: Promise<{ range?: string; show?: string }>;
}) {
  const params = await searchParams;
  const requested = Number(params?.range);
  const show = SHOWS.find((o) => o.key === params?.show)?.key ?? "approved";
  const rangeDays = RANGES.find((r) => r.days === requested)?.days ?? 30;
  const rangeStart = new Date();
  rangeStart.setDate(rangeStart.getDate() - (rangeDays - 1));
  rangeStart.setHours(0, 0, 0, 0);

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.role !== "manager" || roleData.approvalStatus !== "approved") {
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  }

  const { selected } = await getSelectedWorkspace(supabase, user.id);
  const orgId = selected?.id;
  if (!orgId) {
    return (
      <div className="max-w-6xl space-y-8">
        <PageHeader
          title="Team activity"
          breadcrumbs={[{ label: "Team overview", href: "/manager" }, { label: "Activity" }]}
        />
        <Card>
          <EmptyState
            icon={Users}
            title="No team assigned"
            description="Ask an admin to assign you to a team."
          />
        </Card>
      </div>
    );
  }

  const [timeEntriesResult, pendingCount, membersResult] = await Promise.all([
    supabase
      .from("time_entries")
      .select(
        `
        id,
        started_at,
        ended_at,
        duration_seconds,
        approval_status,
        description,
        user_id,
        project:projects(name)
      `,
      )
      .eq("organization_id", orgId)
      .gte("started_at", rangeStart.toISOString()),
    countPendingWorkApprovals(supabase, [orgId]),
    supabase
      .from("organization_members")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("role", "member"),
  ]);

  const timeEntries = timeEntriesResult.data;
  const memberCount = membersResult.count;

  const periodEntries = timeEntries || [];
  const secondsBy = (status: string) =>
    periodEntries
      .filter((e) => e.approval_status === status)
      .reduce((acc, e) => acc + (e.duration_seconds || 0), 0);
  const hoursBy = (status: string) => (secondsBy(status) / 3600).toFixed(1);
  const entries =
    show === "all" ? periodEntries : periodEntries.filter((e) => e.approval_status === show);
  const showMeta = SHOWS.find((o) => o.key === show)!;
  const totalSeconds = entries.reduce(
    (acc, curr) => acc + (curr.duration_seconds || 0),
    0,
  );
  const totalHours = (totalSeconds / 3600).toFixed(1);

  const projectMap: Record<string, number> = {};
  entries.forEach((e) => {
    const proj = Array.isArray(e.project) ? e.project[0] : e.project;
    const name = proj?.name || "General";
    projectMap[name] = (projectMap[name] || 0) + (e.duration_seconds || 0);
  });

  const projectChartData: ProjectMetric[] = Object.entries(projectMap).map(
    ([name, sec]) => ({
      name,
      hours: Number((sec / 3600).toFixed(1)),
    }),
  );

  const daysOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const dailyMap: Record<string, number> = {};
  for (let i = rangeDays - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${daysOfWeek[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`;
    dailyMap[key] = 0;
  }

  entries.forEach((e) => {
    const d = new Date(e.started_at);
    const key = `${daysOfWeek[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`;
    if (dailyMap[key] !== undefined) {
      dailyMap[key] += e.duration_seconds || 0;
    }
  });

  const weeklyChartData: DailyMetric[] = Object.entries(dailyMap).map(
    ([day, sec]) => ({
      day,
      hours: Number((sec / 3600).toFixed(1)),
    }),
  );

  const csvExportEntries: CSVEntry[] = entries.map((e) => {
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

  const projectRank = [...projectChartData].sort((x, y) => y.hours - x.hours);
  const topHours = Math.max(projectRank[0]?.hours ?? 0, 1);

  return (
    <div className="space-y-6">
      <section
        aria-label="Summary"
        className="lift animate-rise flex flex-col gap-8 rounded-lg border border-slate-200 bg-card p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between"
      >
        <div>
          <h1 className="text-sm text-slate-500">Team activity and reports</h1>
          <p className="mt-3 flex items-baseline gap-2">
            <span className="text-6xl font-semibold tabular-nums tracking-tight text-slate-950">{totalHours}</span>
            <span className="text-lg text-slate-500">{showMeta.total}</span>
          </p>
          <p className="mt-2 text-sm text-slate-500">
            {entries.length} work {entries.length === 1 ? "entry" : "entries"} from {memberCount || 0} team{" "}
            {(memberCount || 0) === 1 ? "member" : "members"} in the last {rangeDays} days.
          </p>
          <p className="mt-1 text-sm text-slate-500">
            In this period: {hoursBy("approved")}h approved, {hoursBy("pending")}h waiting for approval, {hoursBy("rejected")}h not approved.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <nav aria-label="Show hours" className="flex max-w-full overflow-x-auto rounded-lg border border-slate-300 p-0.5">
            {SHOWS.map((o) => (
              <Link
                key={o.key}
                href={`/manager/analytics?range=${rangeDays}&show=${o.key}`}
                aria-current={o.key === show ? "page" : undefined}
                className={`inline-flex h-9 items-center whitespace-nowrap rounded-md px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  o.key === show ? "gloss bg-primary text-primary-foreground" : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {o.label}
              </Link>
            ))}
          </nav>
          <nav aria-label="Date range" className="flex rounded-lg border border-slate-300 p-0.5">
            {RANGES.map((r) => (
              <Link
                key={r.days}
                href={`/manager/analytics?range=${r.days}&show=${show}`}
                aria-current={r.days === rangeDays ? "page" : undefined}
                className={`inline-flex h-9 items-center whitespace-nowrap rounded-md px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  r.days === rangeDays ? "gloss bg-primary text-primary-foreground" : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {r.label}
              </Link>
            ))}
          </nav>
          <Link
            href="/manager/members"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ClipboardCheck aria-hidden="true" className="size-4" />
            {pendingCount === null ? "Work approvals" : pendingCount > 0 ? `${pendingCount} work ${pendingCount === 1 ? "approval" : "approvals"} waiting` : "No work approvals waiting"}
          </Link>
          <ExportCsvButton entries={csvExportEntries} filename={`trackme-hours-${show}-${rangeDays}d.csv`} label="Export these hours (CSV)" />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel index={2} title="Daily activity" description={`${showMeta.label} hours per day, last ${rangeDays} days`}>
          <WeeklyChart data={weeklyChartData} />
        </Panel>

        <Panel index={3} title="Hours per project" description={`${showMeta.label} hours, most first`}>
          {projectRank.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No hours to show for this selection</p>
          ) : (
            <ol className="space-y-4">
              {projectRank.map((project, i) => (
                <li key={project.name}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="font-mono text-xs text-slate-500">{i + 1}</span>
                      <span className="truncate font-medium text-slate-900">{project.name}</span>
                    </span>
                    <span className="tabular-nums text-slate-600">{project.hours}h</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-slate-100">
                    <div
                      className={i === 0 ? "h-full rounded-full bg-indigo-500" : "h-full rounded-full bg-slate-400"}
                      style={{ width: `${(project.hours / topHours) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  );
}
