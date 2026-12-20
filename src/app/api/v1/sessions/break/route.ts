import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTrackingAccess } from "@/lib/tracking-access";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const access = await getTrackingAccess(supabase, request);
    if (!access.ok) {
      return NextResponse.json(
        { error: access.httpStatus === 401 ? "Unauthorized" : "Forbidden" },
        { status: access.httpStatus },
      );
    }
    const { user, organizationId } = access;

    const { session_id, type } = await request.json();

    if (
      !session_id ||
      !["break_start", "break_end"].includes(type)
    ) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const newStatus = type === "break_start" ? "paused" : "active";

    const { data: updated, error: updateError } = await supabase
      .from("work_sessions")
      .update({ status: newStatus, updated_at: new Date().toISOString() })
      .eq("id", session_id)
      .eq("user_id", user.id)
      .eq("organization_id", organizationId)
      .select("id");

    if (updateError)
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    if (!updated || updated.length === 0)
      return NextResponse.json({ error: "Session not found" }, { status: 404 });

    const { error: eventError } = await supabase
      .from("activity_events")
      .insert({
        organization_id: organizationId,
        session_id,
        user_id: user.id,
        event_type: type,
        recorded_at: new Date().toISOString(),
      });
    if (eventError)
      return NextResponse.json({ error: eventError.message }, { status: 500 });

    return NextResponse.json({ status: "ok" });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal Server Error" },
      { status: 500 },
    );
  }
}
