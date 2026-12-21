"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { reviewTimeEntry } from "@/lib/attendance";

async function checkManagerPermission(organizationId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error("Unauthorized");

  const { data: member } = await supabase
    .from("organization_members")
    .select("role, approval_status")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .single();

  if (
    !member ||
    member.role !== "manager" ||
    member.approval_status !== "approved"
  ) {
    throw new Error("Forbidden: only approved managers can manage approvals.");
  }

  return { supabase, user };
}

async function reviewEntry(
  entryId: string,
  organizationId: string,
  decision: "approved" | "rejected",
  note?: string,
) {
  const { supabase } = await checkManagerPermission(organizationId);
  // The database re-checks that the caller manages the entry's workspace and
  // records who decided, when, and why.
  const result = await reviewTimeEntry(supabase, { entryId, decision, note });
  if (!result.ok) return { error: result.message };
  revalidatePath("/manager/members", "page");
  revalidatePath("/member/history", "page");
  return { success: true };
}

export async function approveTimeEntry(
  entryId: string,
  organizationId: string,
  note?: string,
) {
  return reviewEntry(entryId, organizationId, "approved", note);
}

export async function rejectTimeEntry(
  entryId: string,
  organizationId: string,
  note?: string,
) {
  return reviewEntry(entryId, organizationId, "rejected", note);
}
