import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { RATE_LIMITS, rateLimitMessage, ipCheck, withinRateLimits } from "@/lib/rate-limit";
import { hashPairingCode, normalizePairingCode } from "@/lib/extension-pairing";
import { mintExtensionSession } from "@/lib/extension-session";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

const INVALID = "That code is invalid or has expired. Get a new one.";

/**
 * Step 2: the extension trades the one-time code for a session of the same
 * account, sealed (lib/extension-token.ts). No password is ever involved.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const code = normalizePairingCode((body as { code?: unknown }).code);
  if (!code) {
    return NextResponse.json({ error: INVALID }, { status: 400 });
  }

  const admin = createAdminClient();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!admin || !url || !anonKey) {
    return NextResponse.json(
      { error: "Pairing is not available right now." },
      { status: 503 },
    );
  }

  const limit = await withinRateLimits(admin, [
    await ipCheck("pair", RATE_LIMITS.pairingPerIp),
  ]);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: rateLimitMessage(limit) },
      { status: limit.status === "limited" ? 429 : 503, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  // Single atomic statement: only one caller can consume an unused, live code.
  const { data: consumed, error: consumeError } = await admin
    .from("extension_pairing_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("code_hash", hashPairingCode(code))
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("user_id");

  if (consumeError || !consumed || consumed.length !== 1) {
    return NextResponse.json({ error: INVALID }, { status: 400 });
  }

  const session = await mintExtensionSession(admin, consumed[0].user_id, url, anonKey);
  if (!session) {
    return NextResponse.json(
      { error: "Could not connect right now. Please try again." },
      { status: 500 },
    );
  }

  return NextResponse.json(session, { headers: { "Cache-Control": "no-store" } });
}
