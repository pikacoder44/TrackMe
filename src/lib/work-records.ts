import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, formatHoursMinutes, zonedToIso, type DateRange } from "./work-hours";

/** One row of the database function member_work_records (migration 00028). */
export interface WorkRecord {
  session_id: string | null;
  time_entry_id: string | null;
  entry_type: string;
  session_status: string | null;
  started_at: string;
  ended_at: string | null;
  worked_seconds: number;
  break_seconds: number;
  approval_status: string | null;
  flag_reason: string | null;
  end_reason: string | null;
  description: string | null;
}

export interface HistoryItem {
  id: string;
  at: string;
  who: string;
  what: string;
  reason: string | null;
}

interface AuditRow {
  id: number;
  actor_id: string;
  operation: string;
  detail: Record<string, unknown> | null;
  created_at: string;
}

/** Written by the database for things nobody did by hand (attendance_system_actor). */
const SYSTEM_ACTOR = "00000000-0000-0000-0000-000000000000";

const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const hours = (value: unknown) => formatHoursMinutes(typeof value === "number" ? value : 0);

/** Audit rows in plain words. Unknown operations are left out rather than shown raw. */
export function describeAudit(
  rows: AuditRow[],
  names: Map<string, string>,
  formatTime: (iso: string) => string,
): HistoryItem[] {
  return rows.flatMap((row) => {
    const d = row.detail ?? {};
    const from = text(d.startsAt) ? ` from ${formatTime(d.startsAt as string)}` : "";
    const until = text(d.endsAt) ? ` until ${formatTime(d.endsAt as string)}` : "";
    const what: Record<string, string> = {
      review_entry: d.new === "approved" ? "Approved manual time" : "Declined time",
      adjust_entry: `Changed hours from ${hours(d.old_duration_seconds)} to ${hours(d.new_duration_seconds)}`,
      manager_clock_out: text(d.endedAt) ? `Ended the shift at ${formatTime(d.endedAt as string)}` : "Ended the shift",
      scheduled_clock_out: "Shift ended on schedule",
      extension_grant: `Added extra time${until}`,
      extension_cancel: "Cancelled extra time",
      extra_shift_approve: `Approved an extra shift${from}${until}`,
      extra_shift_cancel: `Cancelled the extra shift${until}`,
      member_removed: "Removed from the team",
    };
    if (!what[row.operation]) return [];
    return [{
      id: String(row.id),
      at: row.created_at,
      who: row.actor_id === SYSTEM_ACTOR ? "Automatic" : names.get(row.actor_id) ?? "A manager",
      what: what[row.operation],
      reason: text(d.reason) ?? text(d.note),
    }];
  });
}

export interface MemberRecords {
  records: WorkRecord[];
  history: HistoryItem[];
  extension: { id: string; endsAt: string; reason: string } | null;
  /** Approved extra shifts that are not over yet, soonest first. */
  extraShifts: { id: string; startsAt: string; endsAt: string; reason: string }[];
  failed: boolean;
}

/** Everything the "Work records" part of a member's page shows, for one team and date range. */
export async function getMemberRecords(
  supabase: SupabaseClient,
  organizationId: string,
  userId: string,
  range: DateRange,
  timeZone: string,
): Promise<MemberRecords> {
  const [recordsResult, auditResult, extensionsResult] = await Promise.all([
    supabase.rpc("member_work_records", {
      p_org: organizationId, p_user: userId, p_from: range.from, p_to: range.to,
    }),
    supabase
      .from("attendance_audit")
      .select("id, actor_id, operation, detail, created_at")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .eq("outcome", "applied")
      .in("source", ["manager", "system"])
      .gte("created_at", zonedToIso(`${range.from}T00:00`, timeZone)!)
      .lt("created_at", zonedToIso(`${addDays(range.to, 1)}T00:00`, timeZone)!)
      .order("id", { ascending: false })
      .limit(100),
    supabase
      .from("shift_extensions")
      .select("id, starts_at, ends_at, reason")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .is("revoked_at", null)
      .gt("ends_at", new Date().toISOString())
      .order("starts_at")
      .limit(50),
  ]);
  if (recordsResult.error) {
    console.error("[manager] work records failed:", recordsResult.error.code, recordsResult.error.message);
  }
  const audit = (auditResult.data ?? []) as AuditRow[];
  const { data: actors } = audit.length
    ? await supabase
        .from("profiles")
        .select("id, full_name, email")
        .in("id", [...new Set(audit.map((row) => row.actor_id))])
    : { data: [] };
  const names = new Map(
    (actors ?? []).map((a) => [a.id as string, (a.full_name || a.email?.split("@")[0] || "A manager") as string]),
  );
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  const approved = (extensionsResult.data ?? []).map((e) => ({
    id: e.id as string, startsAt: e.starts_at as string | null, endsAt: e.ends_at as string, reason: e.reason as string,
  }));
  return {
    records: (recordsResult.data ?? []) as WorkRecord[],
    history: describeAudit(audit, names, (iso) => time.format(new Date(iso))),
    extension: approved.find((e) => e.startsAt === null) ?? null,
    extraShifts: approved.flatMap((e) => (e.startsAt === null ? [] : [{ ...e, startsAt: e.startsAt }])),
    failed: Boolean(recordsResult.error),
  };
}
