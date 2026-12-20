import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTrackingAccess } from "@/lib/tracking-access";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const access = await getTrackingAccess(supabase, request);
    if (!access.ok) {
      return NextResponse.json(
        {
          error:
            access.decision.status === "pending"
              ? "Your account is waiting for manager approval."
              : access.decision.status === "rejected"
                ? "Your request was not approved."
                : access.httpStatus === 401
                  ? "Unauthorized"
                  : "Forbidden",
          approval_status: access.decision.status,
        },
        { status: access.httpStatus },
      );
    }
    const { user, organizationId } = access;

    // Complete any stale open sessions before starting a new one
    await supabase
      .from("work_sessions")
      .update({ status: "completed", ended_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .in("status", ["active", "paused"]);

    const { data: session, error: insertError } = await supabase
      .from("work_sessions")
      .insert({
        organization_id: organizationId,
        user_id: user.id,
        status: "active",
        started_at: new Date().toISOString(),
      })
      .select("id, organization_id")
      .single();

    if (insertError || !session) {
      return NextResponse.json(
        { error: insertError?.message || "Failed to create session" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      sessionId: session.id,
      organizationId: session.organization_id,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal Server Error" },
      { status: 500 },
    );
  }
}
