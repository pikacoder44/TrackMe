import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { forgetDevice, validateDeviceKey } from "@/lib/extension-device";
import { bearerToken, openToken } from "@/lib/extension-token";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

const done = (status = 204) => new NextResponse(null, { status });

/**
 * The extension ends its own session. Only the session of the token sent is revoked, and
 * Supabase Auth checks that token; the website stays signed in. With `deviceKey` (the person
 * pressed Disconnect) the browser is also removed from their connected browsers.
 */
export async function POST(request: Request) {
  const sent = bearerToken(request);
  if (!sent) return done();
  const token = openToken("access", sent) ?? sent;
  const admin = createAdminClient();
  if (!admin) return done(503);
  const body = (await request.json().catch(() => null)) as { deviceKey?: unknown } | null;
  const deviceKey = validateDeviceKey(body?.deviceKey);
  let forgotten = true;
  if (deviceKey) {
    // Before the session ends: afterwards the token no longer says who this is.
    const { data } = await admin.auth.getUser(token);
    forgotten = Boolean(data?.user) && (await forgetDevice(admin, data!.user!.id, deviceKey));
  }
  await admin.auth.admin.signOut(token, "local").catch(() => {});
  // Never report a removal that did not happen.
  return done(forgotten ? 204 : 503);
}
