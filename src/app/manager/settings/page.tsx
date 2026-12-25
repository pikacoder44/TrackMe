import Link from "next/link";
import { redirect } from "next/navigation";
import { getRequestSession, getRequestWorkspace } from "@/lib/request-session";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { TeamCodeForm } from "./team-code-form";
import { ShiftScheduleForm } from "./shift-schedule-form";
import { getShiftSchedule, isSchedulerRunning } from "@/lib/shift-schedule";
import { listScheduleRequests } from "@/lib/schedule-requests";
import { ScheduleRequests } from "@/components/dashboard/schedule-requests";

interface OrgWithDetails {
  id: string;
  name: string;
  team_code: string | null;
  require_approval: boolean;
}

export default async function SettingsPage() {
  const { supabase, user } = await getRequestSession();

  if (!user) redirect("/login");

  const { selected } = await getRequestWorkspace();
  // Row security limits each of these to teams this person manages; nothing is
  // shown before the membership below is confirmed.
  const [{ data: membership }, schedule, schedulerRunning, requests] = selected
    ? await Promise.all([
        supabase
          .from("organization_members")
          .select(
            "role, approval_status, organization:organizations(id, name, team_code, require_approval)",
          )
          .eq("user_id", user.id)
          .eq("organization_id", selected.id)
          .eq("role", "manager")
          .eq("approval_status", "approved")
          .maybeSingle(),
        getShiftSchedule(supabase, selected.id),
        isSchedulerRunning(supabase),
        listScheduleRequests(supabase, selected.id),
      ])
    : [{ data: null }, null, false, []];

  const role = membership?.role;
  const isManager =
    role === "manager" && membership?.approval_status === "approved";
  const org = membership?.organization as unknown as OrgWithDetails | null;

  if (!isManager || !org) {
    return (
      <div className="max-w-3xl space-y-6">
        <PageHeader
          title="Settings"
          breadcrumbs={[{ label: "Overview", href: "/manager" }, { label: "Settings" }]}
        />
        <Card className="border-destructive/20 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive-ink text-base">
              Access Restricted
            </CardTitle>
            <CardDescription>
              Only approved team managers can change these settings.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const sections = [
    { href: "#joining", label: "Joining" },
    { href: "#team-code", label: "Team code" },
    { href: "#schedule", label: "Shift schedule" },
  ];

  return (
    <div className="grid gap-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
      <nav aria-label="Settings sections" className="lg:sticky lg:top-24 lg:self-start">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Settings</h1>
        <p className="mt-1 text-sm text-slate-500">{org.name}</p>
        <ul className="mt-5 flex gap-1 overflow-x-auto lg:flex-col">
          {sections.map((section) => (
            <li key={section.href} className="shrink-0">
              <a
                href={section.href}
                className="block rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 max-w-3xl space-y-6">
        <TeamCodeForm
          organizationId={org.id}
          initialTeamCode={org.team_code}
          initialRequireApproval={org.require_approval ?? true}
        />

        <ScheduleRequests requests={requests} userId={user.id} />

        <ShiftScheduleForm
          organizationId={org.id}
          initial={schedule}
          schedulerRunning={schedulerRunning}
        />

        {/* Older links to #invites land here. */}
        <p id="invites" className="scroll-mt-20 text-sm text-slate-500">
          Invitations are on the{" "}
          <Link href="/manager/members#invites" className="font-medium text-slate-900 underline">
            Team page
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
