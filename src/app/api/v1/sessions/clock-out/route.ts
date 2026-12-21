import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  failure,
  resolveAttendanceContext,
  runAttendanceCommand,
  sourceForRequest,
} from "@/lib/attendance/service";
import { errorResponse, readBody, str, unauthorized } from "@/lib/attendance/http";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/**
 * Clock out of a specific shift. The shift id is required so a late retry can
 * never close a newer shift. Repeating it returns the original result.
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const ctx = await resolveAttendanceContext(supabase, request);
    if (!ctx) return unauthorized();
    const body = await readBody(request);
    const sessionId = str(body.session_id);
    if (!sessionId) {
      return NextResponse.json({ error: "session_id required" }, { status: 400 });
    }
    const res = await runAttendanceCommand(supabase, ctx, {
      operation: "clock_out",
      source: sourceForRequest(request),
      sessionId,
      idempotencyKey: str(body.idempotency_key),
    });
    if (!res.ok) {
      return res.code === "session_mismatch" || res.code === "no_open_session"
        ? NextResponse.json({ error: "Session not found", code: res.code }, { status: 404 })
        : errorResponse(res);
    }
    return NextResponse.json({
      status: "ok",
      duration_seconds: res.completed?.durationSeconds ?? 0,
      completed: res.completed,
      outcome: res.outcome,
      replayed: res.replayed,
      attendance: res.attendance,
    });
  } catch (err) {
    console.error("[clock-out]", err);
    return errorResponse(failure("internal"));
  }
}
