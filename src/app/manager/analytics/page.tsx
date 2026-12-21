import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  ProjectChart,
  ProjectMetric,
} from "@/components/dashboard/analytics/project-chart";
import {
  WeeklyChart,
  DailyMetric,
} from "@/components/dashboard/analytics/weekly-chart";
import { Clock, ClipboardCheck, Users } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { EmptyState } from "@/components/ui/empty-state";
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

  return (
    <div className="max-w-6xl space-y-8">
      <PageHeader
        title="Team activity"
        breadcrumbs={[{ label: "Team overview", href: "/manager" }, { label: "Activity" }]}
        description="Hours logged by your team, across projects and days."
        actions={
          <ExportCsvButton
            entries={csvExportEntries}
            filename="trackme-analytics.csv"
            label="Export Report (CSV)"
          />
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          index={1}
          icon={Clock}
          label="Total hours logged"
          value={`${totalHours}h`}
          hint={`${entries.length} work ${entries.length === 1 ? "entry" : "entries"}`}
        />
        <StatCard
          index={2}
          icon={Users}
          tone="success"
          href="/manager#team-members"
          label="Team members"
          value={memberCount || 0}
        />
        <StatCard
          index={3}
          icon={ClipboardCheck}
          tone={(pendingCount || 0) > 0 ? "warning" : "success"}
          href="/manager/members"
          label="Waiting for review"
          value={pendingCount || 0}
          hint={
            (pendingCount || 0) > 0 ? (
              <Link
                href="/manager/members"
                className="relative z-10 font-medium text-indigo-600 hover:underline"
              >
                Review now
              </Link>
            ) : (
              "All caught up"
            )
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card style={{ "--i": 4 } as React.CSSProperties} className="animate-rise shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">Hours per Project</CardTitle>
            <CardDescription>Work time by project</CardDescription>
          </CardHeader>
          <CardContent>
            <ProjectChart data={projectChartData} />
          </CardContent>
        </Card>

        <Card style={{ "--i": 5 } as React.CSSProperties} className="animate-rise shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">Weekly Activity Trend</CardTitle>
            <CardDescription>Hours worked over the last 7 days</CardDescription>
          </CardHeader>
          <CardContent>
            <WeeklyChart data={weeklyChartData} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
