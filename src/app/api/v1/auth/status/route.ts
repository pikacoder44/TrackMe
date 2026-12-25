import { NextResponse } from "next/server";
import { extensionCaller } from "@/lib/extension-token";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  decideTracking,
  getRequestUser,
  type AccountStatus,
} from "@/lib/tracking-access";
import { findOpenShift, managesWorkspace } from "@/lib/manager-work";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/**
 * Server-verified account state for the dashboard and the extension.
 * `status` is one of: unauthenticated, pending, approved, rejected, no_team,
 * not_allowed. `canTrack` is the only flag the extension needs to gate tracking.
 */
export async function GET(request: Request) {
  try {
    const caller = await extensionCaller(request);
    const { supabase } = caller;
    const user = await getRequestUser(supabase, caller.request);

    if (!user) {
      const status: AccountStatus = "unauthenticated";
      return NextResponse.json(
        { authenticated: false, status, canTrack: false },
        { status: 200 },
      );
    }

    const roleData = await resolveUserSystemRole(supabase, user);
    const decision = decideTracking(roleData);

    // A manager on shift in another of their teams is tracked there, so name that one.
    let organizationId = decision.organizationId;
    if (roleData.role === "manager" && decision.canTrack) {
      const shift = await findOpenShift(supabase, user.id);
      if (shift && (await managesWorkspace(supabase, user.id, shift.organization_id))) {
        organizationId = shift.organization_id;
      }
    }

    const [profileResult, orgResult] = await Promise.all([
      supabase
        .from("profiles")
        .select("full_name, username")
        .eq("id", user.id)
        .maybeSingle(),
      organizationId || roleData.organizationId
        ? supabase
            .from("organizations")
            .select("name")
            .eq("id", (organizationId || roleData.organizationId)!)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    return NextResponse.json({
      authenticated: true,
      status: decision.status,
      canTrack: decision.canTrack,
      userId: user.id,
      email: user.email,
      fullName:
        profileResult.data?.full_name || user.email?.split("@")[0] || null,
      username: profileResult.data?.username || null,
      organizationId,
      organizationName: orgResult.data?.name || null,
      role: roleData.role,
      approvalStatus: roleData.approvalStatus,
    });
  } catch {
    return NextResponse.json(
      { error: "Could not check your account right now." },
      { status: 500 },
    );
  }
}
