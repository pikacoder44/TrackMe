import type { Tone } from "@/components/ui/stat-card";

export interface HoursEntry {
  entry_type?: string | null;
  approval_status?: string | null;
  flag_reason?: string | null;
}

/**
 * The one rule for which recorded time counts:
 *  - automatic entries (from a shift) count unless a manager declined them;
 *  - manual entries count only once a manager approved them.
 * SQL has the same rule for daily totals (attendance_daily_hours, migration 00028).
 */
export function countsTowardHours(entry: HoursEntry): boolean {
  if (entry.entry_type === "break") return false;
  if (entry.entry_type === "manual") return entry.approval_status === "approved";
  return entry.approval_status !== "rejected";
}

/** Plain words for an entry's state. Automatic entries never "wait": they already count. */
export function describeEntry(entry: HoursEntry): { label: string; tone: Tone } {
  if (entry.approval_status === "rejected") return { label: "Not counted", tone: "danger" };
  if (entry.entry_type === "manual" && entry.approval_status !== "approved") {
    return { label: "Waiting for review", tone: "warning" };
  }
  if (entry.flag_reason === "adjusted") return { label: "Corrected", tone: "brand" };
  return entry.entry_type === "manual"
    ? { label: "Approved", tone: "success" }
    : { label: "Recorded", tone: "neutral" };
}

export function formatHoursMinutes(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.floor((seconds ?? 0) / 60));
  const hours = Math.floor(total / 60);
  return hours > 0 ? `${hours}h ${total % 60}m` : `${total}m`;
}

export type HoursGrouping = "day" | "week" | "month";

/** Calendar dates are handled as UTC midnights so no local clock can shift them. */
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export function addDays(day: string, days: number): string {
  const date = utc(day);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDay(date);
}

/** Today's date on the clock of `timeZone`. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

/** One point per day, week (from Monday) or month between two dates, empty ones included. */
export function groupHours(
  rows: { day: string; seconds: number }[],
  from: string,
  to: string,
  by: HoursGrouping,
): { day: string; hours: number }[] {
  const keyOf = (day: string) => {
    if (by === "month") return `${day.slice(0, 7)}-01`;
    if (by === "week") return addDays(day, -((utc(day).getUTCDay() + 6) % 7));
    return day;
  };
  const totals = new Map<string, number>();
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (!totals.has(keyOf(day))) totals.set(keyOf(day), 0);
  }
  for (const row of rows) {
    const key = keyOf(row.day);
    if (totals.has(key)) totals.set(key, totals.get(key)! + row.seconds);
  }
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    ...(by === "month" ? { month: "short", year: "numeric" } : { month: "short", day: "numeric" }),
  });
  return [...totals].map(([key, seconds]) => ({
    day: label.format(utc(key)),
    hours: Number((seconds / 3600).toFixed(1)),
  }));
}

/** "2026-05-04T17:30" on the clock of `timeZone`, as an ISO instant. Null when it is not a time. */
export function zonedToIso(local: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const wall = Date.parse(`${local}:00Z`);
  if (!Number.isFinite(wall)) return null;
  const offset = (at: number) => Date.parse(`${toZonedInput(new Date(at), timeZone)}:00Z`) - at;
  // The second pass uses the offset in force at the answer itself (clock changes).
  return new Date(wall - offset(wall - offset(wall))).toISOString();
}

/** An instant as the value of a datetime-local field on the clock of `timeZone`. */
export function toZonedInput(at: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(at);
  return `${todayIn(timeZone, at)}T${time}`;
}

export interface DateRange {
  from: string;
  to: string;
}

const MAX_RANGE_DAYS = 366;
const validDay = (value: string | undefined): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(utc(value).getTime()) && isoDay(utc(value)) === value;

/** The dates a page shows: ?from&to when they make sense, else the last ?range days. */
export function parseRange(
  params: { from?: string; to?: string; range?: string } | undefined,
  today: string,
  defaultDays = 30,
): DateRange {
  const { from, to } = params ?? {};
  if (validDay(from) && validDay(to) && from <= to) {
    const earliest = addDays(to, -(MAX_RANGE_DAYS - 1));
    return { from: from < earliest ? earliest : from, to };
  }
  const days = [7, 30, 90].find((d) => String(d) === params?.range) ?? defaultDays;
  return { from: addDays(today, 1 - days), to: today };
}
