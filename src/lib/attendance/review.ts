import type { SupabaseClient } from "@supabase/supabase-js";
import { failure } from "./service";
import type { AttendanceErrorCode } from "./types";

/**
 * Manager actions on a finished shift. Both go through audited database
 * functions that re-check that the caller is an approved manager of the
 * entry's workspace. Managers never edit durations or timestamps directly.
 */
export type ReviewResult =
  | { ok: true; outcome: "applied" | "noop"; pending?: boolean }
  | Extract<ReturnType<typeof failure>, { ok: false }>;

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN = new Set([
  "forbidden", "own_entry", "already_reviewed", "reason_required", "no_open_session",
  "invalid_time", "invalid_timezone", "invalid_days", "no_schedule", "extension_exists", "not_later",
  "shift_planned", "extra_shift_exists",
  "request_pending", "request_closed", "request_stale", "own_request",
]);

/** One reading of every manager function's answer. */
export function mapManagerResult(data: unknown, error: { code?: string; message?: string } | null): ReviewResult {
  if (error) {
    if (error.code === "28000") return failure("unauthenticated");
    if (error.code === "42501") return failure("forbidden");
    if (error.code === "22023") return failure("invalid_request");
    console.error("[attendance] review error", error.code, error.message);
    return failure("internal");
  }
  const r = data as { ok?: boolean; code?: string; outcome?: "applied" | "noop"; pending?: boolean } | null;
  if (r?.ok) return { ok: true, outcome: r.outcome ?? "applied", ...(r.pending ? { pending: true } : {}) };
  return failure(r?.code && KNOWN.has(r.code) ? (r.code as AttendanceErrorCode) : "internal");
}

export async function reviewTimeEntry(
  supabase: SupabaseClient,
  input: { entryId: string; decision: "approved" | "rejected"; note?: string | null },
): Promise<ReviewResult> {
  if (!UUID.test(input.entryId)) return failure("invalid_request");
  const { data, error } = await supabase.rpc("attendance_review_entry", {
    p_entry: input.entryId,
    p_decision: input.decision,
    p_note: input.note?.trim() || null,
  });
  return mapManagerResult(data, error);
}

/** An explicit, reasoned correction. Original values stay in the audit trail. */
export async function adjustTimeEntry(
  supabase: SupabaseClient,
  input: { entryId: string; durationSeconds: number; reason: string },
): Promise<ReviewResult> {
  if (!UUID.test(input.entryId) || !Number.isInteger(input.durationSeconds)) {
    return failure("invalid_request");
  }
  const { data, error } = await supabase.rpc("attendance_adjust_entry", {
    p_entry: input.entryId,
    p_new_duration_seconds: input.durationSeconds,
    p_reason: input.reason,
  });
  return mapManagerResult(data, error);
}
