import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/**
 * The extension ends its own session when it disconnects. Only the session of the token sent
 * is revoked, and Supabase Auth checks that token; the website stays signed in.
 */
export async function POST(request: Request) {
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim();
  const admin = createAdminClient();
  if (token && admin) await admin.auth.admin.signOut(token, "local").catch(() => {});
  return new NextResponse(null, { status: 204 });
}
