"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { getManagerUnassignmentScope } from "@/lib/admin-dashboard";

import { createAdminClient } from "@/lib/supabase/admin";
import { generateTeamCode } from "@/lib/team-code";
import { formatSupabaseError } from "@/lib/supabase/error-utils";

async function assertSuperAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error("Unauthorized");

  const { role } = await resolveUserSystemRole(supabase, user);
  if (role !== "super_admin") {
    throw new Error("Forbidden: Super Admin access required.");
  }

  return { supabase, user };
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The one profile named by an id, email or username, or null. The text is only ever a
 * value for one column: never part of a filter expression, and never a pattern.
 */
async function findProfile(db: Awaited<ReturnType<typeof createClient>>, identifier: string) {
  if (identifier.includes("*")) return null; // PostgREST reads * as a wildcard
  const exact = identifier.replace(/[\\%_]/g, "\\$&");
  const columns = db.from("profiles").select("id, username, email, role, approval_status");
  const { data } = await (UUID.test(identifier)
    ? columns.eq("id", identifier)
    : columns.ilike(identifier.includes("@") ? "email" : "username", exact)
  ).maybeSingle();
  return data;
}

/** Returns only real registered approved managers (tied to actual auth.users). */
export async function getCandidateManagers() {
  const { supabase } = await assertSuperAdmin();
  const adminClient = createAdminClient();
  const db = adminClient || supabase;

  const { data, error } = await db
    .from("profiles")
    .select("id, full_name, username, email, role, approval_status")
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .order("username");

  if (error || !data) {
    return [];
  }

  return data.map((p) => ({
    id: p.id,
    username: p.username || (p.email ? p.email.split("@")[0] : "manager"),
    fullName:
      p.full_name ||
      p.username ||
      (p.email ? p.email.split("@")[0] : "Manager"),
    email: p.email || "",
  }));
}

export async function createTeamAction(formData: FormData) {
  const teamName = ((formData.get("teamName") as string) || "").trim();
  const teamColor = ((formData.get("teamColor") as string) || "#3B82F6").trim();
  const rawManager = (
    (formData.get("managerId") as string) ||
    (formData.get("managerUsername") as string) ||
    ""
  ).trim();

  if (!teamName) {
    return { error: "Team name is required." };
  }

  try {
    const { supabase } = await assertSuperAdmin();
    const adminClient = createAdminClient();
    const db = adminClient || supabase;

    const slug = teamName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

    // New teams ask a manager to approve each joiner. A Team Code is the only
    // gate to joining, so approval stays on until a manager turns it off.
    let newOrg: { id: string; name: string; team_code: string; color: string } | null = null;
    let orgError: { message: string } | null = null;
    for (let attempt = 0; attempt < 5 && !newOrg; attempt++) {
      const result = await db
        .from("organizations")
        .insert({
          name: teamName,
          slug,
          team_code: generateTeamCode(),
          color: teamColor,
          require_approval: true,
        })
        .select("id, name, team_code, color")
        .single();
      newOrg = result.data;
      orgError = result.error;
      // 23505: the random code was already taken. Try another.
      if (orgError && (orgError as { code?: string }).code !== "23505") break;
    }

    if (orgError) {
      return { error: formatSupabaseError(orgError) };
    }

    if (rawManager && rawManager !== "none" && newOrg) {
      const managerProfile = await findProfile(db, rawManager);

      // Only assign if this is a real approved manager
      if (
        managerProfile &&
        managerProfile.role === "manager" &&
        managerProfile.approval_status === "approved"
      ) {
        await db.from("organization_members").upsert(
          {
            organization_id: newOrg.id,
            user_id: managerProfile.id,
            role: "manager",
            approval_status: "approved",
          },
          { onConflict: "organization_id,user_id" },
        );
      }
    }

    revalidatePath("/admin", "page");
    revalidatePath("/admin", "layout");
    return { success: true, team: newOrg };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : "Failed to create team.",
    };
  }
}

export async function notifyManagerAction(
  managerId: string,
  organizationId: string,
) {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(managerId) || !uuidPattern.test(organizationId)) {
    return { error: "A valid manager and team are required." };
  }

  try {
    const adminClient = createAdminClient();
    if (!adminClient) return { error: "Reminder service is unavailable." };
    await assertSuperAdmin();

    const reminderDb = adminClient as unknown as {
      rpc: (
        functionName: string,
        args: Record<string, string>,
      ) => Promise<{
        data: Array<{
          reminder_level: number | null;
          error_message: string | null;
        }> | null;
        error: { message: string } | null;
      }>;
    };
    const { data, error } = await reminderDb.rpc(
      "create_manager_report_reminder",
      {
        target_manager_id: managerId,
        target_organization_id: organizationId,
      },
    );

    if (error)
      return { error: "Could not send the reminder. Please try again." };
    const result = data?.[0];
    if (!result || result.error_message || !result.reminder_level) {
      return {
        error:
          result?.error_message ||
          "Could not send the reminder. Please try again.",
      };
    }

    revalidatePath("/admin", "page");
    revalidatePath("/admin", "layout");
    revalidatePath("/manager", "page");
    return { success: true, reminderLevel: result.reminder_level };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : "Failed to send reminder.",
    };
  }
}

export async function assignManagerToTeamAction(
  teamId: string,
  managerUsername: string,
) {
  const cleanIdentifier = (managerUsername || "").trim().toLowerCase();
  if (!teamId || !cleanIdentifier) {
    return { error: "Team and Manager selection are required." };
  }

  try {
    const { supabase } = await assertSuperAdmin();
    const adminClient = createAdminClient();
    const db = adminClient || supabase;

    const managerProfile = await findProfile(db, cleanIdentifier);

    if (!managerProfile) {
      return {
        error: `Profile "${managerUsername}" not found. Please verify the selection.`,
      };
    }

    // Only approved managers with real accounts may be assigned
    if (
      managerProfile.role !== "manager" ||
      managerProfile.approval_status !== "approved"
    ) {
      return { error: "Only approved managers can be assigned to a team." };
    }

    const { error: upsertError } = await db.from("organization_members").upsert(
      {
        organization_id: teamId,
        user_id: managerProfile.id,
        role: "manager",
        approval_status: "approved",
      },
      { onConflict: "organization_id,user_id" },
    );

    if (upsertError) {
      return { error: formatSupabaseError(upsertError) };
    }

    revalidatePath("/admin", "page");
    revalidatePath("/admin", "layout");
    return { success: true, message: "Manager assigned successfully." };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : "Failed to assign manager.",
    };
  }
}

export async function unassignManagerFromTeamAction(
  organizationId: string,
  userId: string,
) {
  if (!organizationId || !userId) {
    return { error: "Team and Manager selection are required." };
  }

  try {
    const { supabase } = await assertSuperAdmin();
    const adminClient = createAdminClient();
    const db = adminClient || supabase;
    const scope = getManagerUnassignmentScope(organizationId, userId);

    const { data, error } = await db
      .from("organization_members")
      .delete()
      .match(scope)
      .select("id")
      .maybeSingle();

    if (error) return { error: formatSupabaseError(error) };
    if (!data) return { error: "Manager assignment not found." };

    revalidatePath("/admin", "page");
    revalidatePath("/admin", "layout");
    return { success: true };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : "Failed to unassign manager.",
    };
  }
}

/** Approve a pending manager registration. */
export async function approveManagerAction(managerId: string) {
  if (!managerId) return { error: "Manager ID is required." };

  try {
    await assertSuperAdmin();
    const adminClient = createAdminClient();
    if (!adminClient) return { error: "Admin client unavailable." };

    const { data, error } = await adminClient
      .from("profiles")
      .update({ approval_status: "approved", is_pending_signup: false })
      .eq("id", managerId)
      .eq("role", "manager")
      // Only a waiting request is decided: access of an approved manager is
      // taken away by removing their team assignment.
      .eq("approval_status", "pending")
      .select("id")
      .maybeSingle();

    if (error) return { error: formatSupabaseError(error) };
    if (!data) return { error: "This request was already decided." };

    revalidatePath("/admin", "page");
    revalidatePath("/admin", "layout");
    return { success: true };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : "Failed to approve manager.",
    };
  }
}

/** Reject a pending manager registration. */
export async function rejectManagerAction(managerId: string) {
  if (!managerId) return { error: "Manager ID is required." };

  try {
    await assertSuperAdmin();
    const adminClient = createAdminClient();
    if (!adminClient) return { error: "Admin client unavailable." };

    const { data, error } = await adminClient
      .from("profiles")
      .update({ approval_status: "rejected", is_pending_signup: false })
      .eq("id", managerId)
      .eq("role", "manager")
      // Only a waiting request is decided: access of an approved manager is
      // taken away by removing their team assignment.
      .eq("approval_status", "pending")
      .select("id")
      .maybeSingle();

    if (error) return { error: formatSupabaseError(error) };
    if (!data) return { error: "This request was already decided." };

    revalidatePath("/admin", "page");
    revalidatePath("/admin", "layout");
    return { success: true };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : "Failed to reject manager.",
    };
  }
}
