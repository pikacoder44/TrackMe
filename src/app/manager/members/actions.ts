"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  adjustTimeEntry,
  approveExtraShift,
  attendanceMessage,
  cancelShiftExtension,
  closeMemberShift,
  extendMemberShift,
  failure,
  removeMember,
  reviewTimeEntry,
  type ReviewResult,
} from "@/lib/attendance";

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
  revalidatePath("/manager", "layout");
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

/**
 * The actions below change recorded work. Each one checks the caller here, and
 * the database function checks again that they manage the team that owns the
 * record, requires the reason and writes the history row.
 */
async function managerAction(
  organizationId: string,
  run: (supabase: Awaited<ReturnType<typeof createClient>>) => Promise<ReviewResult>,
) {
  try {
    const { supabase } = await checkManagerPermission(organizationId);
    const result = await run(supabase);
    if (!result.ok) return { error: result.message };
    revalidatePath("/manager", "layout");
    return { success: true };
  } catch {
    return { error: attendanceMessage("internal") };
  }
}

export async function adjustEntryAction(
  organizationId: string,
  entryId: string,
  durationSeconds: number,
  reason: string,
) {
  return managerAction(organizationId, (supabase) =>
    adjustTimeEntry(supabase, { entryId, durationSeconds, reason }),
  );
}

/** Takes an entry out of the hours. It is never deleted. */
export async function voidEntryAction(organizationId: string, entryId: string, reason: string) {
  return managerAction(organizationId, async (supabase) => {
    if (typeof reason !== "string" || reason.trim().length < 5) return failure("reason_required");
    const { data } = await supabase
      .from("time_entries")
      .select("approval_status")
      .eq("id", entryId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!data) return failure("forbidden");
    // A decision is final, so an approved entry is corrected to zero instead.
    return data.approval_status === "approved"
      ? adjustTimeEntry(supabase, { entryId, durationSeconds: 0, reason })
      : reviewTimeEntry(supabase, { entryId, decision: "rejected", note: reason });
  });
}

export async function closeShiftAction(
  organizationId: string,
  sessionId: string,
  endedAt: string | null,
  reason: string,
) {
  return managerAction(organizationId, (supabase) =>
    closeMemberShift(supabase, { sessionId, endedAt, reason }),
  );
}

export async function extendShiftAction(
  organizationId: string,
  userId: string,
  endsAt: string,
  reason: string,
) {
  return managerAction(organizationId, (supabase) =>
    extendMemberShift(supabase, { organizationId, userId, endsAt, reason }),
  );
}

export async function approveExtraShiftAction(
  organizationId: string,
  userId: string,
  startsAt: string,
  endsAt: string,
  reason: string,
) {
  return managerAction(organizationId, (supabase) =>
    approveExtraShift(supabase, { organizationId, userId, startsAt, endsAt, reason }),
  );
}

export async function cancelExtensionAction(organizationId: string, extensionId: string) {
  return managerAction(organizationId, (supabase) => cancelShiftExtension(supabase, extensionId));
}

export async function removeMemberAction(organizationId: string, userId: string, reason: string) {
  return managerAction(organizationId, (supabase) =>
    removeMember(supabase, { organizationId, userId, reason }),
  );
}
