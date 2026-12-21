import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  resolveAttendanceContext,
  runAttendanceCommand,
  sourceForRequest,
} from "@/lib/attendance/service";
import { errorResponse, readBody, str, unauthorized } from "@/lib/attendance/http";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/** Clock in. Safe to repeat: an open shift is returned, never replaced. */
export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const ctx = await resolveAttendanceContext(supabase, request);
    if (!ctx) return unauthorized();
    const body = await readBody(request);
    const res = await runAttendanceCommand(supabase, ctx, {
      operation: "clock_in",
      source: sourceForRequest(request),
      idempotencyKey: str(body.idempotency_key),
      projectId: str(body.project_id),
      notes: str(body.notes),
    });
    if (!res.ok) return errorResponse(res);
    const session = res.attendance.session;
    return NextResponse.json(
      {
        // Fields older extension builds read.
        sessionId: session?.sessionId,
        organizationId: session?.organizationId,
        attendance: res.attendance,
        outcome: res.outcome,
        replayed: res.replayed,
      },
      { status: res.status },
    );
  } catch (err) {
    console.error("[clock-in]", err);
    return NextResponse.json({ error: "Could not update your shift. Try again." }, { status: 500 });
  }
}
