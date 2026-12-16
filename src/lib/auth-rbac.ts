import type { SupabaseClient, User } from "@supabase/supabase-js";

export type SystemRole = "super_admin" | "manager" | "member";
export type ApprovalStatus = "approved" | "pending" | "rejected";

export function getRoleHome(
  role: string | null | undefined,
  approvalStatus: ApprovalStatus = "approved",
): string {
  if (!role) return "/login";

  const normalized = role.toLowerCase().trim();
  if (normalized === "super_admin") return "/admin/dashboard";
  if (normalized === "manager") {
    return approvalStatus === "approved" ? "/dashboard/manager" : "/dashboard";
  }
  if (normalized === "member" || normalized === "employee") return "/dashboard";
  return "/login";
}

export function isSuperAdmin(role: string | null | undefined): boolean {
  return role?.toLowerCase().trim() === "super_admin";
}

export function isManager(role: string | null | undefined): boolean {
  return role?.toLowerCase().trim() === "manager";
}

export function isEmployee(role: string | null | undefined): boolean {
  const normalized = role?.toLowerCase().trim();
  return normalized === "member" || normalized === "employee";
}

export async function resolveUserSystemRole(
  supabase: SupabaseClient,
  user: User,
): Promise<{
  role: SystemRole;
  organizationId: string | null;
  approvalStatus: ApprovalStatus;
}> {
  const [profileResult, membershipsResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("role, approval_status")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("organization_members")
      .select("organization_id, role, approval_status")
      .eq("user_id", user.id),
  ]);

  const profile = profileResult.data;
  const memberships = membershipsResult.data || [];

  if (profile?.role === "super_admin") {
    return {
      role: "super_admin",
      organizationId: null,
      approvalStatus: "approved",
    };
  }

  if (profile?.role === "manager") {
    const managerMembership = memberships.find(
      (membership) => membership.role === "manager",
    );
    return {
      role: "manager",
      organizationId: managerMembership?.organization_id || null,
      approvalStatus:
        (profile.approval_status as ApprovalStatus) ||
        (managerMembership?.approval_status as ApprovalStatus) ||
        "pending",
    };
  }

  if (profile?.role === "member" || profile?.role === "employee") {
    const memberMembership = memberships.find(
      (membership) =>
        membership.role === "member" || membership.role === "employee",
    );
    return {
      role: "member",
      organizationId: memberMembership?.organization_id || null,
      approvalStatus:
        (profile.approval_status as ApprovalStatus) ||
        (memberMembership?.approval_status as ApprovalStatus) ||
        "approved",
    };
  }

  const superAdminMembership = memberships.find(
    (membership) => membership.role === "super_admin",
  );
  if (superAdminMembership) {
    return {
      role: "super_admin",
      organizationId: null,
      approvalStatus: "approved",
    };
  }

  const managerMembership = memberships.find(
    (membership) => membership.role === "manager",
  );
  if (managerMembership) {
    return {
      role: "manager",
      organizationId: managerMembership.organization_id,
      approvalStatus:
        (managerMembership.approval_status as ApprovalStatus) || "pending",
    };
  }

  const memberMembership = memberships.find(
    (membership) =>
      membership.role === "member" || membership.role === "employee",
  );
  if (memberMembership) {
    return {
      role: "member",
      organizationId: memberMembership.organization_id,
      approvalStatus:
        (memberMembership.approval_status as ApprovalStatus) || "approved",
    };
  }

  return { role: "member", organizationId: null, approvalStatus: "pending" };
}
