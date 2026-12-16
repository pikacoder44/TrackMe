"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { formatSupabaseError } from "@/lib/supabase/error-utils";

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

  if (newCode.length < 4 || newCode.length > 20) {
    return { error: "Team Code must be between 4 and 20 characters." };
  }

  try {
    const { supabase } = await getManagerContext(organizationId);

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

    revalidatePath("/dashboard/settings", "page");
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
    const { supabase } = await getManagerContext(organizationId);

    const randomDigits = Math.floor(1000 + Math.random() * 9000).toString();
    const newCode = `TRACK-${randomDigits}`;

    const { error } = await supabase
      .from("organizations")
      .update({ team_code: newCode, updated_at: new Date().toISOString() })
      .eq("id", organizationId);

    if (error) {
      return { error: formatSupabaseError(error) };
    }

    revalidatePath("/dashboard/settings", "page");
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

    revalidatePath("/dashboard/settings", "page");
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
    const { supabase } = await getManagerContext(organizationId);

    const { data: org } = await supabase
      .from("organizations")
      .select("name, team_code")
      .eq("id", organizationId)
      .single();

    if (!org) return { error: "Organization not found." };

    const { data: profile } = await supabase
      .from("profiles")
      .select("id")
      .ilike("email", cleanEmail)
      .maybeSingle();

    if (profile) {
      await supabase.from("organization_members").upsert(
        {
          organization_id: organizationId,
          user_id: profile.id,
          role: "member",
          approval_status: "approved",
        },
        { onConflict: "organization_id,user_id" },
      );
    }

    revalidatePath("/dashboard/settings", "page");
    return {
      success: true,
      message: `Invitation registered for ${cleanEmail}. Direct Join Link: /join/${org.team_code}`,
    };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}
