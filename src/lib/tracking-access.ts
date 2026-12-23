import type { SupabaseClient, User } from "@supabase/supabase-js";
import { resolveUserSystemRole, type ApprovalStatus } from "@/lib/auth-rbac";

/**
 * Account state shared by the dashboard, the browser extension and the
 * tracking API. It is always derived from verified server state.
 */
export type AccountStatus =
  | "unauthenticated"
  | "pending"
  | "approved"
  | "rejected"
  | "no_team"
  | "not_allowed";

export interface TrackingDecision {
  status: AccountStatus;
  canTrack: boolean;
  organizationId: string | null;
}

interface RoleData {
  role: string;
  organizationId: string | null;
  approvalStatus: ApprovalStatus;
  isPendingSignup: boolean;
}

/** Pure decision from resolved role data. Only approved people may track. */
export function decideTracking(roleData: RoleData): TrackingDecision {
  if (roleData.role === "super_admin") {
    return { status: "not_allowed", canTrack: false, organizationId: null };
  }
  if (roleData.approvalStatus === "rejected") {
    return { status: "rejected", canTrack: false, organizationId: null };
  }
  if (roleData.approvalStatus !== "approved" || roleData.isPendingSignup) {
    return { status: "pending", canTrack: false, organizationId: null };
  }
  if (!roleData.organizationId) {
    return { status: "no_team", canTrack: false, organizationId: null };
  }
  return {
    status: "approved",
    canTrack: true,
    organizationId: roleData.organizationId,
  };
}

/**
 * The extension authenticates with a Bearer access token. The web app uses
 * cookies. Both resolve to the same Supabase user.
 */
export async function getRequestUser(
  supabase: SupabaseClient,
  request: Request,
): Promise<User | null> {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1]?.trim();
  const { data, error } = token
    ? await supabase.auth.getUser(token)
    : await supabase.auth.getUser();
  if (error || !data?.user) return null;
  return data.user;
}

export type TrackingAccessResult =
  | {
      ok: true;
      user: User;
      organizationId: string;
      /** Account role, for a manager's several teams. Not authorization. */
      role: string;
      decision: TrackingDecision;
    }
  | {
      ok: false;
      httpStatus: 401 | 403;
      decision: TrackingDecision;
    };

export async function getTrackingAccess(
  supabase: SupabaseClient,
  request: Request,
): Promise<TrackingAccessResult> {
  const user = await getRequestUser(supabase, request);
  if (!user) {
    return {
      ok: false,
      httpStatus: 401,
      decision: {
        status: "unauthenticated",
        canTrack: false,
        organizationId: null,
      },
    };
  }
  const roleData = await resolveUserSystemRole(supabase, user);
  const decision = decideTracking(roleData);
  if (!decision.canTrack || !decision.organizationId) {
    return { ok: false, httpStatus: 403, decision };
  }
  return { ok: true, user, organizationId: decision.organizationId, role: roleData.role, decision };
}
