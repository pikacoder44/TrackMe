import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { withdrawTrackingConsent } from "@/lib/extension-consent";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/**
 * The extension ends its own session when it disconnects. Only the session of the token sent
 * is revoked, and Supabase Auth checks that token; the website stays signed in.
 * `withdraw` (the person pressed Disconnect) also takes back their agreement.
 */
export async function POST(request: Request) {
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim();
  const admin = createAdminClient();
  if (!token || !admin) return new NextResponse(null, { status: token ? 503 : 204 });
  const body = (await request.json().catch(() => null)) as { withdraw?: unknown } | null;
  if (body?.withdraw === true) {
    // Before the session ends: afterwards the token no longer says who this is.
    const { data } = await admin.auth.getUser(token);
    if (!data?.user || !(await withdrawTrackingConsent(admin, data.user.id))) {
      return new NextResponse(null, { status: 503 });
    }
  }
  await admin.auth.admin.signOut(token, "local").catch(() => {});
  return new NextResponse(null, { status: 204 });
}
