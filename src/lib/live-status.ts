/**
 * Live status of a team member, derived on the server from two facts:
 *  - the shift record (`work_sessions`), which says whether they are clocked in, and
 *  - the newest activity tick from the extension, which says whether the
 *    browser is still reporting.
 * An open shift alone never means "working": without a recent tick the member
 * is shown as Offline. Nothing here stores state; it is recomputed on every read.
 */

export type LiveStatus = "working" | "idle" | "on_break" | "offline" | "off_shift";

export type TickType = "active_tick" | "idle_tick";

/** How old the newest tick may be and still count as "reporting now". */
export const DEFAULT_FRESH_SECONDS = 150;
const MIN_FRESH_SECONDS = 60;
const MAX_FRESH_SECONDS = 600;

/**
 * Freshness window in milliseconds. The extension ticks every 30 s, so the
 * default of 150 s tolerates a few missed ticks (a sleeping worker, a slow
 * network). Override with ACTIVITY_FRESH_SECONDS (60-600).
 */
export function freshnessMs(env: string | undefined = process.env.ACTIVITY_FRESH_SECONDS): number {
  const parsed = Number(env);
  const seconds = Number.isFinite(parsed) && env !== undefined && env !== "" ? parsed : DEFAULT_FRESH_SECONDS;
  return Math.min(MAX_FRESH_SECONDS, Math.max(MIN_FRESH_SECONDS, Math.round(seconds))) * 1000;
}

/** Ticks are read from this far back, so an Offline member can show "last seen". */
export const LOOKBACK_MS = 15 * 60 * 1000;

/** A tick stamped later than this ahead of the server clock is ignored. */
const FUTURE_TOLERANCE_MS = 60 * 1000;

export interface LiveInput {
  /** Open shift state from `work_sessions`, or null when clocked out. */
  sessionStatus: "active" | "paused" | null;
  sessionStartedAt: string | null;
  lastTickType: TickType | null;
  lastActivityAt: string | null;
}

export function deriveLiveStatus(input: LiveInput, nowMs: number, freshMs: number): LiveStatus {
  if (!input.sessionStatus) return "off_shift";
  if (input.sessionStatus === "paused") return "on_break";
  if (!input.lastTickType || !input.lastActivityAt) return "offline";
  const at = Date.parse(input.lastActivityAt);
  if (!Number.isFinite(at) || at > nowMs + FUTURE_TOLERANCE_MS) return "offline";
  if (nowMs - at > freshMs) return "offline";
  return input.lastTickType === "idle_tick" ? "idle" : "working";
}

export interface TickRow {
  user_id: string;
  event_type: string;
  window_title: string | null;
  app_name: string | null;
  recorded_at: string;
}

export interface LatestTick {
  tickType: TickType;
  recordedAt: string;
  windowTitle: string | null;
  appName: string | null;
}

/**
 * Newest usable tick per member. A tick counts only if it was recorded during
 * the member's current shift and is not stamped in the future; rows from an
 * earlier shift never make a new shift look active.
 */
export function pickLatestTicks(
  rows: TickRow[],
  shiftStartByUser: Map<string, string>,
  nowMs: number,
): Map<string, LatestTick> {
  const latest = new Map<string, LatestTick>();
  for (const row of rows) {
    if (row.event_type !== "active_tick" && row.event_type !== "idle_tick") continue;
    const startedAt = shiftStartByUser.get(row.user_id);
    if (!startedAt) continue;
    const at = Date.parse(row.recorded_at);
    if (!Number.isFinite(at) || at > nowMs + FUTURE_TOLERANCE_MS) continue;
    if (at < Date.parse(startedAt)) continue;
    const current = latest.get(row.user_id);
    if (current && Date.parse(current.recordedAt) >= at) continue;
    latest.set(row.user_id, {
      tickType: row.event_type,
      recordedAt: row.recorded_at,
      windowTitle: row.window_title,
      appName: row.app_name,
    });
  }
  return latest;
}

// Minimal shape of the Supabase query builder used below (keeps this file free
// of client types so it can be unit tested with a stand-in).
interface TickQuery extends PromiseLike<{ data: unknown; error: unknown }> {
  eq(column: string, value: string): TickQuery;
  in(column: string, values: string[]): TickQuery;
  gte(column: string, value: string): TickQuery;
  order(column: string, options: { ascending: boolean }): TickQuery;
  limit(count: number): TickQuery;
}
export interface TickSource {
  rpc?(
    fn: "latest_activity_ticks",
    args: { p_organization_id: string; p_since: string },
  ): PromiseLike<{ data: unknown; error: unknown }>;
  from(table: "activity_events"): {
    select(columns: string): TickQuery;
  };
}

// Ticks arrive about every 30 s; this leaves room for several per member over
// the look-back window. If a workspace ever exceeds it, only the oldest rows of
// the busiest members are cut, never a member's newest tick.
const ROWS_PER_MEMBER = 40;

/**
 * Latest tick per member for the whole team in one round trip, with no
 * per-member queries. Row security still applies, so a manager only receives
 * their own workspace.
 * Preferred: `latest_activity_ticks` (migration 00026), one row per member.
 * Fallback while that migration is not applied: a plain query over the look-back
 * window, capped. The cap means a member flooding ticks could hide others'
 * older rows, which then show as Offline (never as Working).
 */
export async function fetchLatestTicks(
  supabase: TickSource,
  organizationId: string,
  shiftStartByUser: Map<string, string>,
  nowMs: number,
): Promise<{ ticks: Map<string, LatestTick>; failed: boolean }> {
  const userIds = [...shiftStartByUser.keys()];
  if (userIds.length === 0) return { ticks: new Map(), failed: false };
  const since = new Date(nowMs - LOOKBACK_MS).toISOString();

  if (supabase.rpc) {
    const rpc = await supabase.rpc("latest_activity_ticks", {
      p_organization_id: organizationId,
      p_since: since,
    });
    if (!rpc.error) {
      return { ticks: pickLatestTicks((rpc.data || []) as TickRow[], shiftStartByUser, nowMs), failed: false };
    }
  }

  const { data, error } = await supabase
    .from("activity_events")
    .select("user_id, event_type, window_title, app_name, recorded_at")
    .eq("organization_id", organizationId)
    .in("user_id", userIds)
    .in("event_type", ["active_tick", "idle_tick"])
    .gte("recorded_at", since)
    .order("recorded_at", { ascending: false })
    .limit(userIds.length * ROWS_PER_MEMBER);
  if (error) return { ticks: new Map(), failed: true };
  return { ticks: pickLatestTicks((data || []) as TickRow[], shiftStartByUser, nowMs), failed: false };
}

export interface FeedEntry {
  id: string;
  eventType: string;
  recordedAt: string;
}

/**
 * The Activity list as shown: the current tab first (only when the member is
 * Working or Idle and that tick is still fresh), then everything else newest
 * first. Sorting uses the timestamps, never display text; duplicate ids are
 * dropped; unparseable timestamps sort last.
 */
export function splitCurrentActivity<T extends FeedEntry>(
  events: T[],
  status: LiveStatus,
  nowMs: number,
  freshMs: number,
): { current: T | null; history: T[] } {
  const time = (e: T) => {
    const t = Date.parse(e.recordedAt);
    return Number.isFinite(t) ? t : -Infinity;
  };
  const seen = new Set<string>();
  const sorted = events
    .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
    .sort((a, b) => time(b) - time(a));
  let current: T | null = null;
  if (status === "working" || status === "idle") {
    current =
      sorted.find((e) => {
        if (e.eventType !== "active_tick" && e.eventType !== "idle_tick") return false;
        const t = time(e);
        return t <= nowMs + FUTURE_TOLERANCE_MS && nowMs - t <= freshMs;
      }) ?? null;
  }
  return { current, history: current ? sorted.filter((e) => e !== current) : sorted };
}
