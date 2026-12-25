import type { SupabaseClient } from "@supabase/supabase-js";

export const HISTORY_PAGE_ROWS = 50;

export const HISTORY_COLUMNS =
  "id, started_at, ended_at, duration_seconds, entry_type, approval_status, flag_reason, description, project:projects(name)";

/** A person's own time entries, newest first. The id keeps the order fixed between pages. */
export function ownEntries(supabase: SupabaseClient, userId: string, from: number, to: number) {
  return supabase
    .from("time_entries")
    .select(HISTORY_COLUMNS)
    .eq("user_id", userId)
    .order("started_at", { ascending: false })
    .order("id")
    .range(from, to);
}

/** `?page=` as a whole number from 1; anything else is the first page. */
export function historyPage(value: string | string[] | undefined): number {
  const page = typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : 1;
  return Math.max(1, page);
}
