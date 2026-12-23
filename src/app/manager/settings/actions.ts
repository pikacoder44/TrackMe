"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { saveShiftSchedule } from "@/lib/attendance";
import type { ShiftDay } from "@/lib/shift-schedule";
import { formatSupabaseError } from "@/lib/supabase/error-utils";
import { generateTeamCode, MIN_TEAM_CODE_LENGTH } from "@/lib/team-code";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  RATE_LIMITS,
  rateLimitMessage,
  rateKey,
  withinRateLimits,
} from "@/lib/rate-limit";

// Changing codes (and learning that one is taken) is limited per manager.
async function codeChangeCheck(userId: string) {
  const r = await withinRateLimits(createAdminClient(), [
    { key: rateKey("codechange:user", userId), ...RATE_LIMITS.regenerateTeamCode },
  ]);
  return r;
}

async function getManagerContext(organizationId: string) {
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
    throw new Error(
      "Unauthorized: only approved managers can update team settings.",
    );
  }

  return { supabase, user };
}

export async function updateTeamCode(formData: FormData) {
  const organizationId = formData.get("organizationId") as string;
  const newCode = ((formData.get("teamCode") as string) || "")
    .trim()
    .toUpperCase();

  if (!organizationId || !newCode) {
    return { error: "Organization ID and Team Code are required." };
  }

  if (newCode.length < MIN_TEAM_CODE_LENGTH || newCode.length > 20) {
    return {
      error: `Team Code must be between ${MIN_TEAM_CODE_LENGTH} and 20 characters.`,
    };
  }

  try {
    const { supabase, user } = await getManagerContext(organizationId);
    const change = await codeChangeCheck(user.id);
    if (!change.allowed) return { error: rateLimitMessage(change) };

    const { error } = await supabase
      .from("organizations")
      .update({ team_code: newCode, updated_at: new Date().toISOString() })
      .eq("id", organizationId);

    if (error) {
      if (error.code === "23505") {
        return {
          error:
            "This Secret Team Code is already taken by another organization.",
        };
      }
      return { error: formatSupabaseError(error) };
    }

    revalidatePath("/manager/settings", "page");
    revalidatePath("/manager/members", "page"); // the join link is there
    return { success: true, teamCode: newCode };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}

export async function regenerateTeamCode(organizationId: string) {
  if (!organizationId) {
    return { error: "Organization ID is required." };
  }

  try {
    const { supabase, user } = await getManagerContext(organizationId);
    const change = await codeChangeCheck(user.id);
    if (!change.allowed) return { error: rateLimitMessage(change) };

    let newCode = "";
    let lastError: Parameters<typeof formatSupabaseError>[0] = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      newCode = generateTeamCode();
      const { error } = await supabase
        .from("organizations")
        .update({ team_code: newCode, updated_at: new Date().toISOString() })
        .eq("id", organizationId);
      lastError = error;
      if (!error || error.code !== "23505") break; // 23505: code already taken, try another
    }
    if (lastError) {
      return { error: formatSupabaseError(lastError) };
    }

    revalidatePath("/manager/settings", "page");
    revalidatePath("/manager/members", "page"); // the join link is there
    return { success: true, teamCode: newCode };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}

export async function toggleManagerApprovalAction(
  organizationId: string,
  requireApproval: boolean,
) {
  if (!organizationId) return { error: "Organization ID is required." };

  try {
    const { supabase } = await getManagerContext(organizationId);

    const { error } = await supabase
      .from("organizations")
      .update({
        require_approval: requireApproval,
        updated_at: new Date().toISOString(),
      })
      .eq("id", organizationId);

    if (error) {
      return { error: formatSupabaseError(error) };
    }

    revalidatePath("/manager/settings", "page");
    return { success: true, requireApproval };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}

export async function sendEmployeeInviteAction(
  organizationId: string,
  email: string,
) {
  const cleanEmail = (email || "").trim().toLowerCase();
  if (!organizationId || !cleanEmail) {
    return { error: "Organization and employee email are required." };
  }

  try {
    const { supabase, user } = await getManagerContext(organizationId);

    const limit = await withinRateLimits(createAdminClient(), [
      { key: rateKey("invite:user", user.id), ...RATE_LIMITS.invitePerManager },
    ]);
    if (!limit.allowed) return { error: rateLimitMessage(limit) };

    // The invitation is only a request. The person must accept it themselves,
    // and the answer never says whether the address has an account.
    const { data, error } = await supabase.rpc("invite_member_by_email", {
      p_org: organizationId,
      p_email: cleanEmail,
    });
    if (error) return { error: formatSupabaseError(error) };
    if (!data?.ok) {
      return {
        error:
          data?.code === "invalid_email"
            ? "Enter a valid email address."
            : "You cannot invite people to this team.",
      };
    }

    revalidatePath("/manager/members", "page");
    return {
      success: true,
      message: `Invitation sent to ${cleanEmail}. They can accept it when they sign in.`,
    };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}

export async function revokeInvitationAction(
  organizationId: string,
  invitationId: string,
) {
  if (!organizationId || !/^[0-9a-f-]{36}$/i.test(invitationId || "")) {
    return { error: "Invitation not found." };
  }
  try {
    const { supabase } = await getManagerContext(organizationId);
    // The database also checks the invitation belongs to a team this manager runs.
    const { data: list } = await supabase.rpc("list_org_invitations", {
      p_org: organizationId,
    });
    if (
      !Array.isArray(list) ||
      !list.some((i: { id: string }) => i.id === invitationId)
    ) {
      return { error: "Invitation not found." };
    }
    const { data, error } = await supabase.rpc("revoke_invitation", {
      p_invitation_id: invitationId,
    });
    if (error || !data?.ok) return { error: "Could not cancel the invitation." };
    revalidatePath("/manager/members", "page");
    return { success: true };
  } catch (err: unknown) {
    return { error: formatSupabaseError(err) };
  }
}

/** Saves the team's shift times. The database checks every value and records the change. */
export async function saveShiftScheduleAction(
  organizationId: string,
  input: { enabled: boolean; timezone: string; days: ShiftDay[] },
) {
  try {
    const { supabase } = await getManagerContext(organizationId);
    const result = await saveShiftSchedule(supabase, {
      organizationId,
      enabled: input.enabled === true,
      timezone: String(input.timezone ?? ""),
      days: (Array.isArray(input.days) ? input.days : [])
        .slice(0, 7)
        .map(({ weekday, start, end }) => ({ weekday, start, end })),
    });
    if (!result.ok) return { error: result.message };
    revalidatePath("/manager", "layout");
    return result.pending ? { success: true, pending: true } : { success: true };
  } catch {
    return { error: "The shift schedule was not saved. Please try again." };
  }
}
