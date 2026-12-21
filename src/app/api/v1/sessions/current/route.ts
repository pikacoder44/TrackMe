import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  failure,
  getAttendance,
  resolveAttendanceContext,
} from "@/lib/attendance/service";
import { errorResponse, unauthorized } from "@/lib/attendance/http";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/**
 * The signed-in member's attendance, wherever it was started. The extension
 * and dashboards read this to follow the database. Identity and workspace come
 * from the verified account, never from the request.
 */
export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const ctx = await resolveAttendanceContext(supabase, request);
    if (!ctx) return unauthorized();
    const res = await getAttendance(supabase, ctx);
    if (!res.ok) return errorResponse(res);
    const s = res.attendance.session;
    return NextResponse.json({
      // The shape older extension builds read.
      session:
        s && s.organizationId === ctx.organizationId
          ? {
              sessionId: s.sessionId,
              organizationId: s.organizationId,
              status: s.status,
              startedAt: s.startedAt,
            }
          : null,
      attendance: res.attendance,
    });
  } catch (err) {
    console.error("[current]", err);
    return errorResponse(failure("internal"));
  }
}
