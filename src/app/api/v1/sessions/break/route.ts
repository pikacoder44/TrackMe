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

/** Start or end a break. Repeating the same transition changes nothing. */
export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const ctx = await resolveAttendanceContext(supabase, request);
    if (!ctx) return unauthorized();
    const body = await readBody(request);
    const sessionId = str(body.session_id);
    if (!sessionId || (body.type !== "break_start" && body.type !== "break_end")) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }
    const res = await runAttendanceCommand(supabase, ctx, {
      operation: body.type,
      source: sourceForRequest(request),
      sessionId,
      idempotencyKey: str(body.idempotency_key),
    });
    if (!res.ok) {
      // Older extension builds treated "no such shift" as 404.
      return res.code === "session_mismatch" || res.code === "no_open_session"
        ? NextResponse.json({ error: "Session not found", code: res.code }, { status: 404 })
        : errorResponse(res);
    }
    return NextResponse.json({
      status: "ok",
      outcome: res.outcome,
      replayed: res.replayed,
      attendance: res.attendance,
    });
  } catch (err) {
    console.error("[break]", err);
    return errorResponse(failure("internal"));
  }
}
