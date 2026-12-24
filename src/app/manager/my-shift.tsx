import { IntentLink } from "@/components/ui/intent-link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TimeTracker } from "@/components/dashboard/time-tracker";
import { TodayShiftsList } from "@/components/dashboard/today-shifts-list";
import { findOpenShift, type Workspace } from "@/lib/manager-work";
import { getShiftSchedule } from "@/lib/shift-schedule";
import { countsTowardHours, todayIn } from "@/lib/work-hours";
import type { WorkRecord } from "@/lib/work-records";
import { SelfApprovalNote } from "./members/self-approval-note";

/**
 * A manager's own attendance: the same tracker, commands and database rules as a
 * member's. Today's hours come from the same functions the team's reports use.
 */
export async function MyShift({
  supabase,
  userId,
  team,
  workspaces,
  otherManagers,
}: {
  supabase: SupabaseClient;
  userId: string;
  team: Workspace;
  workspaces: Workspace[];
  otherManagers: { userId: string; name: string }[] | null;
}) {
  const [open, schedule] = await Promise.all([
    findOpenShift(supabase, userId),
    getShiftSchedule(supabase, team.id),
  ]);
  const trackedTeamId = open?.organization_id ?? team.id;
  const today = todayIn(schedule?.timezone ?? "UTC");
  const range = { p_org: team.id, p_from: today, p_to: today };
  const [hours, records, projects] = await Promise.all([
    supabase.rpc("team_daily_hours", range),
    supabase.rpc("member_work_records", { ...range, p_user: userId }),
    supabase.from("projects").select("id, name").eq("organization_id", trackedTeamId).eq("is_active", true).order("name"),
  ]);
  if (hours.error || records.error) {
    console.error("[manager] own hours failed:", (hours.error ?? records.error)?.message);
  }
  // Unknown is shown as unknown, never as zero.
  const todaySeconds = hours.error
    ? undefined
    : ((hours.data ?? []) as { user_id: string; seconds: number }[])
        .filter((row) => row.user_id === userId)
        .reduce((total, row) => total + Number(row.seconds), 0);
  const shifts = ((records.data ?? []) as WorkRecord[]).flatMap((r) =>
    r.session_id && r.session_status
      ? [{
          id: r.session_id,
          status: r.session_status,
          started_at: r.started_at,
          ended_at: r.ended_at,
          worked_seconds: r.ended_at && countsTowardHours(r) ? r.worked_seconds : null,
        }]
      : [],
  );
  const otherTeam = trackedTeamId !== team.id ? workspaces.find((w) => w.id === trackedTeamId)?.name ?? "another team" : null;

  return (
    <section id="my-shift" aria-label="Your attendance" className="scroll-mt-20 space-y-3">
      {otherTeam && (
        <p role="status" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {`Your open shift is in ${otherTeam}. Clock out there before starting one in ${team.name}.`}
        </p>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <TimeTracker
          key={trackedTeamId}
          organizationId={trackedTeamId}
          activeSession={open}
          projects={projects.data ?? []}
        />
        <div className="min-w-0 space-y-4">
          <TodayShiftsList shifts={shifts} totalSeconds={todaySeconds} historyHref={`/manager/members/${userId}#records`} />
          {schedule?.enabled && otherManagers && <SelfApprovalNote otherManagers={otherManagers} />}
          <p className="text-xs text-slate-500">
            Only another manager can change your recorded time.{" "}
            <IntentLink href={`/manager/members/${userId}#records`} className="font-medium text-slate-900 underline">
              Your records
            </IntentLink>
          </p>
        </div>
      </div>
    </section>
  );
}
