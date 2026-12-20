export interface TimeEntryRow {
  started_at: string;
  duration_seconds: number | null;
}

export interface DailyActivityPoint {
  /** UTC calendar day, YYYY-MM-DD. */
  date: string;
  /** Short axis label, e.g. "Mon 15". */
  label: string;
  /** Full label for tooltips, e.g. "Monday, Dec 15". */
  fullLabel: string;
  seconds: number;
  hours: number;
}

export interface TeamActivitySummary {
  days: DailyActivityPoint[];
  totalSeconds: number;
  previousTotalSeconds: number;
  /** Percent change vs the previous period, or null when it cannot be compared. */
  changePercent: number | null;
  trend: "up" | "down" | "flat" | "none";
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDayStart(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Start (ISO) of the earliest day needed to chart `days` and compare to the period before it. */
export function activityQueryStart(now: Date, days = 7): string {
  return new Date(utcDayStart(now) - (days * 2 - 1) * DAY_MS).toISOString();
}

/**
 * Sum tracked work time per UTC day for the last `days` days (ending today)
 * and compare with the `days` before that. A shift counts on the day it started.
 */
export function buildTeamActivity(
  entries: TimeEntryRow[],
  now: Date,
  days = 7,
): TeamActivitySummary {
  const today = utcDayStart(now);
  const firstDay = today - (days - 1) * DAY_MS;
  const previousFirstDay = firstDay - days * DAY_MS;

  const buckets = new Map<number, number>();
  let previousTotalSeconds = 0;

  for (const entry of entries) {
    const started = Date.parse(entry.started_at);
    const seconds = Math.max(0, Math.floor(entry.duration_seconds ?? 0));
    if (Number.isNaN(started) || seconds === 0) continue;
    const day = utcDayStart(new Date(started));
    if (day >= firstDay && day <= today) {
      buckets.set(day, (buckets.get(day) ?? 0) + seconds);
    } else if (day >= previousFirstDay && day < firstDay) {
      previousTotalSeconds += seconds;
    }
  }

  const weekday = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "UTC",
  });
  const full = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

  const points: DailyActivityPoint[] = [];
  let totalSeconds = 0;
  for (let i = 0; i < days; i++) {
    const day = new Date(firstDay + i * DAY_MS);
    const seconds = buckets.get(day.getTime()) ?? 0;
    totalSeconds += seconds;
    points.push({
      date: day.toISOString().slice(0, 10),
      label: `${weekday.format(day)} ${day.getUTCDate()}`,
      fullLabel: full.format(day),
      seconds,
      hours: Math.round((seconds / 3600) * 10) / 10,
    });
  }

  let changePercent: number | null = null;
  let trend: TeamActivitySummary["trend"] = "none";
  if (totalSeconds > 0 || previousTotalSeconds > 0) {
    if (previousTotalSeconds > 0) {
      changePercent = Math.round(
        ((totalSeconds - previousTotalSeconds) / previousTotalSeconds) * 100,
      );
      trend = changePercent > 0 ? "up" : changePercent < 0 ? "down" : "flat";
    } else {
      trend = "up"; // activity appeared where there was none; no % to quote
    }
  }

  return { days: points, totalSeconds, previousTotalSeconds, changePercent, trend };
}
