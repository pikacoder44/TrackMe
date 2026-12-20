import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  decideTracking,
  getRequestUser,
  type AccountStatus,
} from "@/lib/tracking-access";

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
    const supabase = await createClient();
    const user = await getRequestUser(supabase, request);

    if (!user) {
      const status: AccountStatus = "unauthenticated";
      return NextResponse.json(
        { authenticated: false, status, canTrack: false },
        { status: 200 },
      );
    }

    const roleData = await resolveUserSystemRole(supabase, user);
    const decision = decideTracking(roleData);

    const [profileResult, orgResult] = await Promise.all([
      supabase
        .from("profiles")
        .select("full_name, username")
        .eq("id", user.id)
        .maybeSingle(),
      roleData.organizationId
        ? supabase
            .from("organizations")
            .select("name")
            .eq("id", roleData.organizationId)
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
      organizationId: decision.organizationId,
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
