import { NextResponse } from "next/server";
import type { AttendanceResponse } from "./types";

/** Body for a failed command. Keeps the `error` string older extension builds read. */
export function errorResponse(res: Extract<AttendanceResponse, { ok: false }>) {
  return NextResponse.json(
    {
      error: res.message,
      code: res.code,
      ...(res.approvalStatus ? { approval_status: res.approvalStatus } : {}),
      ...(res.attendance ? { attendance: res.attendance } : {}),
    },
    { status: res.status },
  );
}

export const unauthorized = () =>
  NextResponse.json({ error: "Unauthorized", code: "unauthenticated" }, { status: 401 });

/** Optional JSON body: an empty or invalid body is treated as no fields. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
