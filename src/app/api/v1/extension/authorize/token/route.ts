import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { RATE_LIMITS, ipCheck, rateLimitMessage, withinRateLimits } from "@/lib/rate-limit";
import {
  WEB_GRANT,
  WEB_GRANT_APPROVED,
  challengeFromVerifier,
  hashAuthCode,
  trustedExtensionOrigin,
  validateRedirectUri,
  validateVerifier,
} from "@/lib/extension-oauth";
import { mintExtensionSession } from "@/lib/extension-session";
import { isDeviceRegistered, registerDevice, validateDeviceKey } from "@/lib/extension-device";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

const INVALID = "That sign-in has expired. Connect again from the extension.";
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Last step of browser sign-in: the extension presents the one-time code, the redirect
 * address it used and its PKCE verifier. The code is looked up by
 * hash(code, S256(verifier), redirect), so a wrong verifier or redirect finds nothing.
 * A found code is consumed in one atomic statement, so it works once.
 *
 * `grant: "web"` is the automatic connection: the code came from /api/v1/extension/grant
 * instead of a redirect, and only an extension may trade it. It also sends its device key: a
 * code without the person's click works only for a browser they connected before.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const code = typeof body.code === "string" && body.code.length >= 20 && body.code.length <= 128 ? body.code : null;
  const verifier = validateVerifier(body.codeVerifier);
  const web = body.grant === "web";
  const deviceKey = web ? validateDeviceKey(body.deviceKey) : null;
  const redirectUri = web
    ? deviceKey && trustedExtensionOrigin(request.headers.get("origin")) ? WEB_GRANT : null
    : validateRedirectUri(body.redirectUri);
  if (!code || !verifier || !redirectUri) {
    return NextResponse.json({ error: INVALID }, { status: 400, headers: NO_STORE });
  }

  const admin = createAdminClient();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!admin || !url || !anonKey) {
    return NextResponse.json({ error: "Connecting is not available right now." }, { status: 503, headers: NO_STORE });
  }

  const limit = await withinRateLimits(admin, [await ipCheck("ext-token", RATE_LIMITS.extensionTokenPerIp)]);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: rateLimitMessage(limit) },
      {
        status: limit.status === "limited" ? 429 : 503,
        headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  const challenge = challengeFromVerifier(verifier);
  const unused = admin
    .from("extension_pairing_codes")
    .update({ used_at: new Date().toISOString() });
  const approved = web ? hashAuthCode(code, challenge, WEB_GRANT_APPROVED) : null;
  const found = approved
    ? unused.in("code_hash", [hashAuthCode(code, challenge, WEB_GRANT), approved])
    : unused.eq("code_hash", hashAuthCode(code, challenge, redirectUri));
  const { data: consumed, error } = await found
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("user_id, code_hash");
  if (error || !consumed || consumed.length !== 1) {
    return NextResponse.json({ error: INVALID }, { status: 400, headers: NO_STORE });
  }

  if (deviceKey) {
    const userId = consumed[0].user_id;
    const known =
      consumed[0].code_hash === approved
        ? (await registerDevice(admin, userId, deviceKey)) || null
        : await isDeviceRegistered(admin, userId, deviceKey);
    if (known === null) {
      return NextResponse.json({ error: "Could not connect right now. Please try again." }, { status: 503, headers: NO_STORE });
    }
    if (!known) {
      return NextResponse.json(
        { error: "Connect this browser from TrackMe.", code: "device_unknown" },
        { status: 403, headers: NO_STORE },
      );
    }
  }

  const session = await mintExtensionSession(admin, consumed[0].user_id, url, anonKey);
  if (!session) {
    return NextResponse.json(
      { error: "Could not connect right now. Please try again." },
      { status: 500, headers: NO_STORE },
    );
  }
  return NextResponse.json(session, { headers: NO_STORE });
}
