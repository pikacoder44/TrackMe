import type { SupabaseClient } from "@supabase/supabase-js";
import type { ShiftDay } from "@/lib/shift-schedule";
import { failure } from "./service";
import { mapManagerResult, UUID, type ReviewResult } from "./review";

/**
 * Manager actions on a team's shifts (migrations 00027, 00028 and 00030). Like the review
 * actions, each is one audited database function that finds the caller itself and
 * checks they are an approved manager of that team. Ids passed here only say what
 * to act on; they never grant anything.
 */
async function run(
  supabase: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
  ids: string[],
): Promise<ReviewResult> {
  if (!ids.every((id) => UUID.test(id))) return failure("invalid_request");
  const { data, error } = await supabase.rpc(fn, args);
  return mapManagerResult(data, error);
}

const validTime = (iso: string) => Number.isFinite(Date.parse(iso));

/** Ends a member's forgotten open shift. `endedAt` null means now. */
export async function closeMemberShift(
  supabase: SupabaseClient,
  input: { sessionId: string; endedAt: string | null; reason: string },
) {
  if (input.endedAt !== null && !validTime(input.endedAt)) return failure("invalid_time");
  return run(supabase, "attendance_manager_close", {
    p_session: input.sessionId, p_ended_at: input.endedAt, p_reason: input.reason,
  }, [input.sessionId]);
}

export async function removeMember(
  supabase: SupabaseClient,
  input: { organizationId: string; userId: string; reason: string },
) {
  return run(supabase, "manager_remove_member", {
    p_org: input.organizationId, p_user: input.userId, p_reason: input.reason,
  }, [input.organizationId, input.userId]);
}

export async function saveShiftSchedule(
  supabase: SupabaseClient,
  input: { organizationId: string; enabled: boolean; timezone: string; days: ShiftDay[] },
) {
  return run(supabase, "shift_schedule_save", {
    p_org: input.organizationId, p_enabled: input.enabled, p_timezone: input.timezone, p_days: input.days,
  }, [input.organizationId]);
}

export async function extendMemberShift(
  supabase: SupabaseClient,
  input: { organizationId: string; userId: string; endsAt: string; reason: string },
) {
  if (!validTime(input.endsAt)) return failure("invalid_time");
  return run(supabase, "shift_extension_grant", {
    p_org: input.organizationId, p_user: input.userId, p_ends_at: input.endsAt, p_reason: input.reason,
  }, [input.organizationId, input.userId]);
}

/** Lets a member work at a time without a planned shift, such as a day off. */
export async function approveExtraShift(
  supabase: SupabaseClient,
  input: { organizationId: string; userId: string; startsAt: string; endsAt: string; reason: string },
) {
  if (!validTime(input.startsAt) || !validTime(input.endsAt)) return failure("invalid_time");
  return run(supabase, "shift_extra_approve", {
    p_org: input.organizationId, p_user: input.userId,
    p_starts_at: input.startsAt, p_ends_at: input.endsAt, p_reason: input.reason,
  }, [input.organizationId, input.userId]);
}

export type ScheduleDecision = "approved" | "rejected" | "cancelled";

/** Approves, rejects or withdraws a waiting schedule change. Also for super admins. */
export async function decideScheduleRequest(
  supabase: SupabaseClient,
  requestId: string,
  decision: ScheduleDecision,
) {
  return run(supabase, "shift_schedule_decide", { p_request: requestId, p_decision: decision }, [requestId]);
}

/** Cancels extra time or an extra shift. */
export async function cancelShiftExtension(supabase: SupabaseClient, extensionId: string) {
  return run(supabase, "shift_extension_cancel", { p_extension: extensionId }, [extensionId]);
}
