"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { formatSupabaseError } from "@/lib/supabase/error-utils";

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

export async function approveTimeEntry(
  entryId: string,
  organizationId: string,
) {
  const { supabase } = await checkManagerPermission(organizationId);

  const { error } = await supabase
    .from("time_entries")
    .update({
      approval_status: "approved",
      updated_at: new Date().toISOString(),
    })
    .eq("id", entryId)
    .eq("organization_id", organizationId);

  if (error) return { error: formatSupabaseError(error) };
  revalidatePath("/dashboard/approvals", "page");
  revalidatePath("/dashboard/timesheets", "page");
  return { success: true };
}

export async function rejectTimeEntry(entryId: string, organizationId: string) {
  const { supabase } = await checkManagerPermission(organizationId);

  const { error } = await supabase
    .from("time_entries")
    .update({
      approval_status: "rejected",
      updated_at: new Date().toISOString(),
    })
    .eq("id", entryId)
    .eq("organization_id", organizationId);

  if (error) return { error: formatSupabaseError(error) };
  revalidatePath("/dashboard/approvals", "page");
  revalidatePath("/dashboard/timesheets", "page");
  return { success: true };
}
