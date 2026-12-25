import { NextResponse } from "next/server";
import { extensionCaller } from "@/lib/extension-token";
import {
  failure,
  getAttendance,
  resolveAttendanceContext,
} from "@/lib/attendance/service";
import { errorResponse, unauthorized } from "@/lib/attendance/http";
import { managesWorkspace } from "@/lib/manager-work";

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
    const caller = await extensionCaller(request);
    const { supabase } = caller;
    const ctx = await resolveAttendanceContext(supabase, caller.request);
    if (!ctx) return unauthorized();
    const res = await getAttendance(supabase, ctx);
    if (!res.ok) return errorResponse(res);
    const s = res.attendance.session;
    // The extension follows this shift. A manager's can be in any team they
    // manage; a member's only in their own.
    const followed =
      s &&
      (s.organizationId === ctx.organizationId ||
        (ctx.role === "manager" &&
          (await managesWorkspace(supabase, ctx.user.id, s.organizationId))));
    return NextResponse.json({
      // The shape older extension builds read.
      session:
        followed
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
