import type { SupabaseClient } from "@supabase/supabase-js";
import type { ShiftSchedule } from "@/lib/shift-schedule";

/** A schedule change waiting for a second person (migration 00032). */
export interface ScheduleRequest {
  id: string;
  organizationId: string;
  requestedBy: string;
  requesterName: string;
  proposed: ShiftSchedule;
  current: ShiftSchedule;
}

/**
 * Waiting requests the signed-in person may see: row security limits them to the
 * teams they manage, or all of them for a super admin. Empty when 00032 is not applied.
 */
export async function listScheduleRequests(
  supabase: SupabaseClient,
  organizationId?: string,
): Promise<ScheduleRequest[]> {
  let query = supabase
    .from("shift_schedule_requests")
    .select("id, organization_id, requested_by, enabled, timezone, days, previous")
    .eq("status", "pending");
  if (organizationId) query = query.eq("organization_id", organizationId);
  const { data, error } = await query.order("created_at");
  if (error || !data?.length) return [];
  const { data: people } = await supabase
    .from("profiles")
    .select("id, full_name, email")
    .in("id", data.map((r) => r.requested_by as string));
  const names = new Map(
    (people ?? []).map((p) => [p.id as string, (p.full_name || (p.email as string | null)?.split("@")[0]) as string]),
  );
  return data.map((r) => ({
    id: r.id as string,
    organizationId: r.organization_id as string,
    requestedBy: r.requested_by as string,
    requesterName: names.get(r.requested_by as string) || "A manager",
    proposed: { enabled: r.enabled as boolean, timezone: r.timezone as string, days: r.days as ShiftSchedule["days"] },
    current: r.previous as ShiftSchedule,
  }));
}
