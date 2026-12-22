import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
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

export default async function AnalyticsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.role !== "manager" || roleData.approvalStatus !== "approved") {
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  }

  const { data: memberships } = await supabase
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", user.id);

  const orgId = memberships?.[0]?.organization_id;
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

  const [timeEntriesResult, pendingResult, membersResult] = await Promise.all([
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
      .eq("organization_id", orgId),
    supabase
      .from("time_entries")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("approval_status", "pending"),
    supabase
      .from("organization_members")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId),
  ]);

  const timeEntries = timeEntriesResult.data;
  const pendingCount = pendingResult.count;
  const memberCount = membersResult.count;

  const entries = timeEntries || [];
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
  for (let i = 6; i >= 0; i--) {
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
  const weekTotal = weeklyChartData.reduce((sum, d) => sum + d.hours, 0);

  return (
    <div className="space-y-6">
      <section
        aria-label="Summary"
        className="rail animate-rise flex flex-col gap-8 rounded-2xl border border-slate-200 p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between"
      >
        <div>
          <h1 className="text-sm text-slate-500">Team activity</h1>
          <p className="mt-3 flex items-baseline gap-2">
            <span className="text-6xl font-semibold tabular-nums tracking-tight text-slate-950">{totalHours}</span>
            <span className="text-lg text-slate-500">hours logged</span>
          </p>
          <p className="mt-2 text-sm text-slate-500">
            {entries.length} work {entries.length === 1 ? "entry" : "entries"} from {memberCount || 0} team{" "}
            {(memberCount || 0) === 1 ? "member" : "members"}. {weekTotal.toFixed(1)}h in the last 7 days.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/manager/members"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ClipboardCheck aria-hidden="true" className="size-4" />
            {(pendingCount || 0) > 0 ? `${pendingCount} waiting for review` : "Nothing waiting for review"}
          </Link>
          <ExportCsvButton entries={csvExportEntries} filename="trackme-analytics.csv" label="Export Report (CSV)" />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel index={2} title="Weekly activity" description="Hours worked over the last 7 days">
          <WeeklyChart data={weeklyChartData} />
        </Panel>

        <Panel index={3} title="Hours per project" description="Ranked by time worked">
          {projectRank.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No hours logged yet</p>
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
