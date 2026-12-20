import type { SupabaseClient, User } from "@supabase/supabase-js";

export type SystemRole = "super_admin" | "manager" | "member";
export type ApprovalStatus = "approved" | "pending" | "rejected";

export function getRoleHome(
  role: string | null | undefined,
  approvalStatus: ApprovalStatus = "approved",
  isPendingSignup = false,
): string {
  if (!role) return "/login";
  if (isPendingSignup) return "/pending";

  const normalized = role.toLowerCase().trim();
  if (normalized === "super_admin") return "/admin";
  if (normalized === "manager") {
    return approvalStatus === "approved" ? "/manager" : "/pending";
  }
  if (normalized === "member") {
    return approvalStatus === "approved" ? "/member" : "/pending";
  }
  return "/login";
}

export function isSuperAdmin(role: string | null | undefined): boolean {
  return role?.toLowerCase().trim() === "super_admin";
}

export function isManager(role: string | null | undefined): boolean {
  return role?.toLowerCase().trim() === "manager";
}

export function isMember(role: string | null | undefined): boolean {
  return role?.toLowerCase().trim() === "member";
}

export interface MembershipRow {
  organization_id: string;
  role: string;
  approval_status: string | null;
}

/**
 * Members are gated by their organization membership, which is what managers
 * approve. profiles.approval_status is a denormalised copy and can lag behind
 * (for example when a manager's RLS-scoped profile update touched 0 rows), so
 * it must never override the membership. With several memberships, an
 * approved one wins, then a pending one, then a rejected one.
 */
export function resolveMemberAccess(memberships: MembershipRow[]): {
  organizationId: string | null;
  approvalStatus: ApprovalStatus;
} {
  const rows = memberships.filter((m) => m.role === "member");
  const approved = rows.find((m) => m.approval_status === "approved");
  if (approved) {
    return {
      organizationId: approved.organization_id,
      approvalStatus: "approved",
    };
  }
  const pending = rows.find((m) => m.approval_status === "pending");
  if (pending) {
    return { organizationId: pending.organization_id, approvalStatus: "pending" };
  }
  const rejected = rows.find((m) => m.approval_status === "rejected");
  if (rejected) {
    return {
      organizationId: rejected.organization_id,
      approvalStatus: "rejected",
    };
  }
  return { organizationId: null, approvalStatus: "pending" };
}

export async function resolveUserSystemRole(
  supabase: SupabaseClient,
  user: User,
): Promise<{
  role: SystemRole;
  organizationId: string | null;
  approvalStatus: ApprovalStatus;
  isPendingSignup: boolean;
}> {
  const [profileResult, membershipsResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("role, approval_status, is_pending_signup")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("organization_members")
      .select("organization_id, role, approval_status")
      .eq("user_id", user.id),
  ]);

  const profile = profileResult.data;
  const memberships = membershipsResult.data || [];
  const isPendingSignup =
    profile?.is_pending_signup === true &&
    profile.approval_status !== "approved" &&
    profile.approval_status !== "rejected";

  if (profile?.role === "super_admin") {
    return {
      role: "super_admin",
      organizationId: null,
      approvalStatus: "approved",
      isPendingSignup: false,
    };
  }

  if (profile?.role === "manager") {
    const managerMembership = memberships.find(
      (membership) => membership.role === "manager",
    );
    return {
      role: "manager",
      organizationId: managerMembership?.organization_id || null,
      approvalStatus: isPendingSignup
        ? "pending"
        : (profile.approval_status as ApprovalStatus) ||
          (managerMembership?.approval_status as ApprovalStatus) ||
          "pending",
      isPendingSignup,
    };
  }

  if (profile?.role === "member") {
    const access = resolveMemberAccess(memberships);
    return {
      role: "member",
      organizationId: access.organizationId,
      approvalStatus: access.approvalStatus,
      isPendingSignup: access.approvalStatus === "pending",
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
      isPendingSignup: false,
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
      isPendingSignup: managerMembership.approval_status === "pending",
    };
  }

  if (memberships.some((membership) => membership.role === "member")) {
    const access = resolveMemberAccess(memberships);
    return {
      role: "member",
      organizationId: access.organizationId,
      approvalStatus: access.approvalStatus,
      isPendingSignup: access.approvalStatus === "pending",
    };
  }

  return {
    role: "member",
    organizationId: null,
    approvalStatus: "pending",
    isPendingSignup: true,
  };
}
