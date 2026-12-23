import type { SupabaseClient } from "@supabase/supabase-js";

export interface ShiftDay {
  /** 0 = Sunday, as in the database and Date.getDay(). */
  weekday: number;
  /** "HH:MM" on the team's clock. An end at or before the start is the next day. */
  start: string;
  end: string;
}

export interface ShiftSchedule {
  enabled: boolean;
  timezone: string;
  days: ShiftDay[];
}

/** Monday first, the way people read a work week. */
export const WEEK: { weekday: number; label: string }[] = [
  { weekday: 1, label: "Monday" },
  { weekday: 2, label: "Tuesday" },
  { weekday: 3, label: "Wednesday" },
  { weekday: 4, label: "Thursday" },
  { weekday: 5, label: "Friday" },
  { weekday: 6, label: "Saturday" },
  { weekday: 0, label: "Sunday" },
];

export const endsNextDay = (day: Pick<ShiftDay, "start" | "end">) => day.end <= day.start;

export function describeDay(day: ShiftDay): string {
  return `${day.start} to ${day.end}${endsNextDay(day) ? " (next day)" : ""}`;
}

/** The team's schedule, or null when it never saved one (or 00027 is not applied yet). */
export async function getShiftSchedule(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<ShiftSchedule | null> {
  const { data, error } = await supabase
    .from("shift_schedules")
    .select("enabled, timezone, days:shift_schedule_days(weekday, start_time, end_time)")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error || !data) return null;
  const rows = (data.days ?? []) as { weekday: number; start_time: string; end_time: string }[];
  return {
    enabled: data.enabled === true,
    timezone: (data.timezone as string) || "UTC",
    days: rows.map((d) => ({
      weekday: d.weekday,
      start: d.start_time.slice(0, 5),
      end: d.end_time.slice(0, 5),
    })),
  };
}

const SCHEDULER_LATE_MS = 5 * 60 * 1000;

/** Is the once-a-minute clock-out job (migration 00029) running? */
export async function isSchedulerRunning(supabase: SupabaseClient, nowMs = Date.now()): Promise<boolean> {
  const { data } = await supabase.from("shift_scheduler_status").select("last_run_at").maybeSingle();
  return Boolean(data?.last_run_at) && nowMs - Date.parse(data!.last_run_at as string) < SCHEDULER_LATE_MS;
}
