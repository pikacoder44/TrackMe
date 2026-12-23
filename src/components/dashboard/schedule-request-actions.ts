"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { decideScheduleRequest, type ScheduleDecision } from "@/lib/attendance";

/**
 * For managers and super admins. The database function decides who may do this,
 * from the signed-in session; nobody can decide their own request.
 */
export async function decideScheduleRequestAction(requestId: string, decision: ScheduleDecision) {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return { error: "Please sign in again." };
    const result = await decideScheduleRequest(supabase, String(requestId), decision);
    revalidatePath("/manager", "layout");
    revalidatePath("/admin");
    return result.ok ? { success: true } : { error: result.message };
  } catch {
    return { error: "That didn't work. Please try again." };
  }
}
