import { Suspense } from "react";
import { IntentLink } from "@/components/ui/intent-link";
import { ReportTabSkeleton } from "@/components/dashboard/page-skeletons";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Download, FileText, Monitor, Users } from "lucide-react";
import { getRequestRole, getRequestSession, getRequestWorkspace } from "@/lib/request-session";
import { getShiftSchedule } from "@/lib/shift-schedule";
import { aggregateEventsToAppUsage, formatDurationHHMMSS } from "@/lib/telemetry";
import {
  addDays, countsTowardHours, describeEntry, formatHoursMinutes, groupHours, isoDay, parseRange, todayIn,
  zonedToIso, type DateRange, type HoursGrouping,
} from "@/lib/work-hours";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FIELD_CLASS } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { LinkLabel } from "@/components/ui/pending";
import { StatusBadge } from "@/components/ui/status-badge";
import { AppIcon } from "@/components/ui/app-icon";
import { WeeklyChart } from "@/components/dashboard/analytics/weekly-chart";
import { DailyReportUploader } from "@/components/dashboard/daily-report-uploader";
import { DateRangeFilter } from "@/components/dashboard/date-range-filter";
import { ExportCsvButton, type CSVEntry } from "@/components/dashboard/export-csv-button";
import { UUID } from "@/lib/attendance";

const TABS = [
  { key: "hours", label: "Hours" },
  { key: "apps", label: "App usage" },
  { key: "daily", label: "Daily reports" },
] as const;

const GROUPINGS: { key: HoursGrouping; label: string }[] = [
  { key: "day", label: "Daily" },
  { key: "week", label: "Weekly" },
  { key: "month", label: "Monthly" },
];

interface ReportParams {
  tab?: string;
  range?: string;
  from?: string;
  to?: string;
  group?: string;
  member?: string;
}

interface TabProps {
  supabase: SupabaseClient;
  organizationId: string;
  range: DateRange;
  timeZone: string;
  memberId: string | null;
  names: Map<string, string>;
}

interface Person {
  id: string;
  full_name: string | null;
  email: string | null;
}

const displayName = (p: Person) => p.full_name || p.email?.split("@")[0] || "Unknown";
const tabClass = (active: boolean) =>
  `inline-flex h-9 items-center whitespace-nowrap rounded-md px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
    active ? "gloss bg-primary text-primary-foreground" : "text-slate-700 hover:bg-slate-100"
  }`;

/** Current members and managers, plus the names of people removed since. */
async function loadPeople(supabase: SupabaseClient, organizationId: string) {
  const [{ data: memberships }, { data: removed }] = await Promise.all([
    supabase.from("organization_members").select("user_id, role").eq("organization_id", organizationId),
    supabase
      .from("attendance_audit")
      .select("user_id, detail")
      .eq("organization_id", organizationId)
      .eq("operation", "member_removed")
      .order("id"),
  ]);
  const roles = new Map((memberships ?? []).map((m) => [m.user_id as string, m.role as string]));
  const { data: profiles } = roles.size
    ? await supabase.from("profiles").select("id, full_name, email").in("id", [...roles.keys()])
    : { data: [] };
  const members = new Map<string, string>();
  const managers = new Map<string, string>();
  for (const row of removed ?? []) {
    const name = (row.detail as { name?: string } | null)?.name || "Former member";
    if (!roles.has(row.user_id as string)) members.set(row.user_id as string, `${name} (left)`);
  }
  for (const p of (profiles ?? []) as Person[]) {
    (roles.get(p.id) === "member" ? members : managers).set(p.id, displayName(p));
  }
  return { members, managers };
}

const PAGE = 1000;
const MAX_PAGES = 20;

/** Every entry that counts in the range. The API returns at most 1000 rows at a time. */
async function loadCountedEntries({ supabase, organizationId, range, timeZone, memberId }: TabProps) {
  const rows: {
    id: string; started_at: string; ended_at: string | null; duration_seconds: number | null;
    entry_type: string; approval_status: string; flag_reason: string | null; description: string | null;
    user_id: string; project: { name: string } | { name: string }[] | null;
  }[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let query = supabase
      .from("time_entries")
      .select(
        "id, started_at, ended_at, duration_seconds, entry_type, approval_status, flag_reason, description, user_id, project:projects(name)",
      )
      .eq("organization_id", organizationId)
      .gte("started_at", zonedToIso(`${range.from}T00:00`, timeZone)!)
      .lt("started_at", zonedToIso(`${addDays(range.to, 1)}T00:00`, timeZone)!);
    if (memberId) query = query.eq("user_id", memberId);
    const { data, error } = await query.order("id").range(page * PAGE, (page + 1) * PAGE - 1);
    if (error) return { entries: [], failed: true, cut: false };
    rows.push(...data);
    if (data.length < PAGE) return { entries: rows.filter(countsTowardHours), failed: false, cut: false };
  }
  return { entries: rows.filter(countsTowardHours), failed: false, cut: true };
}

function RankedHours({ rows, empty }: { rows: { key: string; name: React.ReactNode; seconds: number }[]; empty: string }) {
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  const top = Math.max(rows[0].seconds, 1);
  return (
    <ol className="space-y-4">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium text-slate-900">{row.name}</span>
            <span className="shrink-0 tabular-nums text-slate-600">{formatHoursMinutes(row.seconds)}</span>
          </div>
          <div className="mt-1.5 h-1.5 rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-primary" style={{ width: `${(row.seconds / top) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

const sumBy = <T,>(rows: T[], key: (row: T) => string, seconds: (row: T) => number) => {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(key(row), (totals.get(key(row)) ?? 0) + seconds(row));
  // Shares of a shift split at midnight can be a second short: show whole minutes.
  return [...totals]
    .map(([name, total]): [string, number] => [name, Math.round(total / 60) * 60])
    .sort((a, b) => b[1] - a[1]);
};

async function HoursTab({ group, groupLinks, ...props }: TabProps & { group: HoursGrouping; groupLinks: React.ReactNode }) {
  const { supabase, organizationId, range, memberId, names } = props;
  const [hoursResult, { entries, failed, cut }] = await Promise.all([
    // Days, breaks and shifts over midnight are worked out in the database.
    supabase.rpc("team_daily_hours", { p_org: organizationId, p_from: range.from, p_to: range.to }),
    loadCountedEntries(props),
  ]);
  if (hoursResult.error) console.error("[reports] hours failed:", hoursResult.error.code, hoursResult.error.message);
  const rows = ((hoursResult.data ?? []) as { day: string; user_id: string; seconds: number }[]).filter(
    (row) => !memberId || row.user_id === memberId,
  );
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  const projectName = (e: (typeof entries)[number]) =>
    (Array.isArray(e.project) ? e.project[0] : e.project)?.name || "General";
  const csv: CSVEntry[] = entries.map((e) => ({
    id: e.id,
    description: e.description,
    project_name: projectName(e),
    duration_seconds: e.duration_seconds,
    started_at: e.started_at,
    ended_at: e.ended_at,
    approval_status: describeEntry(e).label,
    user_name: names.get(e.user_id) ?? "Former member",
  }));

  return (
    <>
      <section
        aria-label="Summary"
        className="lift animate-rise flex flex-col gap-6 rounded-lg border border-slate-200 bg-card p-6 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <p className="flex items-baseline gap-2">
            <span data-testid="total-hours" className="text-5xl font-semibold tabular-nums tracking-tight text-slate-950">
              {hoursResult.error ? "–" : (total / 3600).toFixed(1)}
            </span>
            <span className="text-lg text-slate-500">hours worked</span>
          </p>
          <p className="mt-2 max-w-xl text-sm text-slate-500">
            {hoursResult.error
              ? "Hours could not be loaded. Refresh the page to try again."
              : "Includes shifts still open. Breaks, declined time and manual time waiting for review are not counted."}
          </p>
          {cut && <p className="mt-1 text-sm text-amber-800">Too many entries for one file. Choose fewer days to export them all.</p>}
          {failed && <p className="mt-1 text-sm text-rose-700">Entries for the export could not be loaded.</p>}
        </div>
        <ExportCsvButton
          entries={csv}
          filename={`trackme-hours-${range.from}-to-${range.to}.csv`}
          label="Export finished entries (CSV)"
        />
      </section>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel title="Hours" action={groupLinks}>
          <WeeklyChart data={groupHours(rows, range.from, range.to, group)} />
        </Panel>
        <div className="space-y-6">
          <Panel title="Hours by member">
            <RankedHours
              empty="No hours in these dates"
              rows={sumBy(rows, (r) => r.user_id, (r) => r.seconds).map(([id, seconds]) => ({
                key: id,
                seconds,
                name: (
                  <IntentLink href={`/manager/members/${id}?from=${range.from}&to=${range.to}#records`} className="hover:underline">
                    {names.get(id) ?? "Former member"}
                  </IntentLink>
                ),
              }))}
            />
          </Panel>
          <Panel title="Hours by project" description="Finished entries only">
            <RankedHours
              empty="No finished entries in these dates"
              rows={sumBy(entries, projectName, (e) => e.duration_seconds ?? 0).map(([name, seconds]) => ({
                key: name, name, seconds,
              }))}
            />
          </Panel>
        </div>
      </div>
    </>
  );
}

async function AppsTab({ supabase, organizationId, range, memberId }: TabProps) {
  const { data, error } = await supabase.rpc("team_app_usage", {
    p_org: organizationId, p_from: range.from, p_to: range.to, p_user: memberId,
  });
  if (error) console.error("[reports] app usage failed:", error.code, error.message);
  const usage = aggregateEventsToAppUsage(
    ((data ?? []) as { app_name: string; event_type: string; ticks: number }[]).map((row) => ({
      app_name: row.app_name, event_type: row.event_type, count: row.ticks,
    })),
  );
  const all = usage.entries.reduce((sum, e) => sum + e.seconds, 0);
  const productive = usage.entries
    .filter((e) => e.productivity === "Productive")
    .reduce((sum, e) => sum + e.seconds, 0);
  if (usage.entries.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Monitor}
          title={error ? "App usage could not be loaded" : "No activity in these dates"}
          description={error ? "Refresh the page to try again." : "Apps show up here while members work with the extension connected."}
        />
      </Card>
    );
  }
  return (
    <>
      <dl className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {[
          ["Productivity", `${Math.round((productive / all) * 100)}%`],
          ["Active time", formatHoursMinutes(usage.activeSeconds)],
          ["Inactive time", formatHoursMinutes(usage.idleSeconds)],
        ].map(([label, value]) => (
          <div key={label} className="p-5">
            <dt className="text-sm text-slate-500">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{value}</dd>
          </div>
        ))}
      </dl>
      <Panel title="Time by app" description="Measured by the browser extension. It can be less than the hours worked." flush>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Time by app table">
          <table className="w-full min-w-xl text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th scope="col" className="px-5 py-3">App</th>
                <th scope="col" className="px-5 py-3">Category</th>
                <th scope="col" className="px-5 py-3">Productivity</th>
                <th scope="col" className="px-5 py-3 text-right">Active</th>
                <th scope="col" className="px-5 py-3 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {usage.entries.map((e) => (
                <tr key={e.app}>
                  <td className="px-5 py-3">
                    <span className="flex items-center gap-3 font-medium text-slate-900">
                      <AppIcon app={e.app} size={24} />
                      <span className="max-w-60 truncate">{e.app}</span>
                    </span>
                  </td>
                  <td className="px-5 py-3 text-slate-600">{e.category}</td>
                  <td className="px-5 py-3">
                    <StatusBadge tone={e.productivity === "Productive" ? "success" : e.productivity === "Non-productive" ? "danger" : "neutral"}>
                      {e.productivity}
                    </StatusBadge>
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums text-slate-600">{e.activityPct}%</td>
                  <td className="px-5 py-3 text-right tabular-nums text-slate-900">{formatDurationHHMMSS(e.seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

const REPORTS_SHOWN = 200;

async function DailyTab({ supabase, organizationId, range, timeZone, memberId, names }: TabProps) {
  // The file itself can be megabytes inside the row, so lists never select it.
  const columns = "id, manager_id, file_name, report_date, created_at";
  let query = supabase
    .from("daily_reports")
    .select(columns)
    .eq("organization_id", organizationId)
    .gte("report_date", range.from)
    .lte("report_date", range.to);
  if (memberId) query = query.eq("manager_id", memberId);
  const [{ data, error }, { data: today }] = await Promise.all([
    query.order("report_date", { ascending: false }).order("created_at", { ascending: false }).limit(REPORTS_SHOWN),
    supabase
      .from("daily_reports")
      .select(columns)
      .eq("organization_id", organizationId)
      .eq("report_date", isoDay(new Date())) // reports are filed under the UTC date
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const reports = data ?? [];
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const sent = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel title="Past reports" description={`Times in ${timeZone.replaceAll("_", " ")}`} flush>
        {reports.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={error ? "Reports could not be loaded" : "No reports in these dates"}
            description={error ? "Refresh the page to try again." : "Choose other dates to see more."}
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {reports.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900">{day.format(new Date(`${r.report_date}T00:00:00Z`))}</p>
                  <p className="mt-0.5 break-words text-xs text-slate-500">
                    {`${r.file_name}. Sent by ${names.get(r.manager_id) ?? "a former manager"}, ${sent.format(new Date(r.created_at))}`}
                  </p>
                </div>
                <a
                  href={`/api/v1/manager/reports/${r.id}`}
                  aria-label={`Open ${r.file_name}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Download aria-hidden="true" className="size-3.5" />
                  Open
                </a>
              </li>
            ))}
          </ul>
        )}
        {reports.length === REPORTS_SHOWN && (
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
            Only the newest {REPORTS_SHOWN} are shown. Choose fewer days to see the rest.
          </p>
        )}
      </Panel>
      <DailyReportUploader
        organizationId={organizationId}
        todayReport={
          today
            ? {
                id: today.id,
                fileName: today.file_name,
                fileUrl: `/api/v1/manager/reports/${today.id}`,
                createdAt: today.created_at,
              }
            : null
        }
      />
    </div>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams?: Promise<ReportParams> }) {
  const params = (await searchParams) ?? {};
  const { supabase, user } = await getRequestSession();
  if (!user) redirect("/login");

  const [roleData, { selected }] = await Promise.all([
    getRequestRole(),
    getRequestWorkspace(),
  ]);
  if (!roleData) redirect("/login");
  if (roleData.role !== "manager" || roleData.approvalStatus !== "approved") {
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  }

  if (!selected) {
    return (
      <div className="max-w-6xl space-y-8">
        <PageHeader title="Reports" breadcrumbs={[{ label: "Overview", href: "/manager" }, { label: "Reports" }]} />
        <Card>
          <EmptyState icon={Users} title="No team assigned" description="Ask an admin to assign you to a team." />
        </Card>
      </div>
    );
  }

  const [schedule, { members, managers }] = await Promise.all([
    getShiftSchedule(supabase, selected.id),
    loadPeople(supabase, selected.id),
  ]);
  const timeZone = schedule?.timezone ?? "UTC";
  const range = parseRange(params, todayIn(timeZone));
  const tab = TABS.find((t) => t.key === params.tab)?.key ?? "hours";
  const group = GROUPINGS.find((g) => g.key === params.group)?.key ?? "day";
  // Daily reports are written by managers; hours and apps cover everyone who works.
  const people = tab === "daily" ? managers : new Map([...members, ...managers]);
  const memberId = params.member && UUID.test(params.member) && people.has(params.member) ? params.member : null;

  const href = (change: Record<string, string>) =>
    `/manager/analytics?${new URLSearchParams({
      tab, from: range.from, to: range.to, group, ...(memberId ? { member: memberId } : {}), ...change,
    })}`;
  const tabProps: TabProps = {
    supabase, organizationId: selected.id, range, timeZone, memberId,
    names: new Map([...members, ...managers]),
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description={selected.name} />
      <nav aria-label="Report type" className="flex w-fit max-w-full overflow-x-auto rounded-lg border border-slate-300 p-0.5">
        {TABS.map((t) => (
          <IntentLink key={t.key} href={href({ tab: t.key })} aria-current={t.key === tab ? "page" : undefined} className={tabClass(t.key === tab)}>
            <LinkLabel>{t.label}</LinkLabel>
          </IntentLink>
        ))}
      </nav>

      <DateRangeFilter
        action="/manager/analytics"
        {...range}
        keep={{ tab, group, ...(memberId ? { member: memberId } : {}) }}
        selectNames={["member"]}
      >
        <label className="space-y-1">
          <span className="block">{tab === "daily" ? "Sent by" : "Member"}</span>
          <select key={memberId} name="member" aria-label={tab === "daily" ? "Sent by" : "Member"} defaultValue={memberId ?? ""} className={`${FIELD_CLASS} w-auto max-w-56`}>
            <option value="">Everyone</option>
            {[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </DateRangeFilter>

      {/* Tabs and dates answer at once; the new key shows the skeleton while the numbers load. */}
      <Suspense key={href({})} fallback={<ReportTabSkeleton />}>
      {tab === "hours" && (
        <HoursTab
          {...tabProps}
          group={group}
          groupLinks={
            <nav aria-label="Group hours" className="flex rounded-lg border border-slate-300 p-0.5">
              {GROUPINGS.map((g) => (
                <IntentLink key={g.key} href={href({ group: g.key })} aria-current={g.key === group ? "page" : undefined} className={tabClass(g.key === group)}>
                  <LinkLabel>{g.label}</LinkLabel>
                </IntentLink>
              ))}
            </nav>
          }
        />
      )}
      {tab === "apps" && <AppsTab {...tabProps} />}
      {tab === "daily" && <DailyTab {...tabProps} />}
      </Suspense>
    </div>
  );
}
