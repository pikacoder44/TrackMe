import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTrackingAccess } from "@/lib/tracking-access";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/**
 * The signed-in member's open shift, wherever it was started (web dashboard or
 * extension). The extension reads this to follow the dashboard. Identity and
 * workspace come from the verified account, never from the request.
 */
export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const access = await getTrackingAccess(supabase, request);
    if (!access.ok) {
      return NextResponse.json(
        {
          error: access.httpStatus === 401 ? "Unauthorized" : "Forbidden",
          approval_status: access.decision.status,
        },
        { status: access.httpStatus },
      );
    }

    const { data, error } = await supabase
      .from("work_sessions")
      .select("id, organization_id, status, started_at")
      .eq("user_id", access.user.id)
      .eq("organization_id", access.organizationId)
      .in("status", ["active", "paused"])
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: "Could not load your current shift." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      session: data
        ? {
            sessionId: data.id,
            organizationId: data.organization_id,
            status: data.status,
            startedAt: data.started_at,
          }
        : null,
    });
  } catch {
    return NextResponse.json(
      { error: "Could not load your current shift." },
      { status: 500 },
    );
  }
}
