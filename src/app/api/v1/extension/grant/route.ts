import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { decideTracking } from "@/lib/tracking-access";
import { RATE_LIMITS, rateKey, rateLimitMessage, withinRateLimits } from "@/lib/rate-limit";
import { fromOwnPage, websiteSession } from "@/lib/website-session";
import {
  AUTH_CODE_TTL_MS,
  WEB_GRANT,
  WEB_GRANT_APPROVED,
  generateAuthCode,
  hashAuthCode,
  validateChallenge,
} from "@/lib/extension-oauth";

/** Automatic extension connection, website side. See lib/website-session.ts for who counts. */
const NO_STORE = { "Cache-Control": "no-store" };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE });
const UNAVAILABLE = "Connecting is not available right now.";

async function signedIn(request: Request) {
  const session = await websiteSession(request.headers);
  if (session.down) return session;
  if (!session.user || !session.website) return { ...session, eligible: false };
  const role = await resolveUserSystemRole(session.supabase, session.user);
  // Only employees who may be tracked right now: not pending, rejected or removed from their team.
  return { ...session, eligible: role.role === "member" && decideTracking(role).canTrack };
}

export async function GET(request: Request) {
  const who = await signedIn(request);
  if (who.down) return fail(503, UNAVAILABLE);
  if (request.headers.has("authorization")) return fail(401, "Sign in first.");
  return NextResponse.json({ userId: who.user?.id ?? null, eligible: who.eligible }, { headers: NO_STORE });
}

/**
 * Issues a 60 second, single use code for the extension that made `codeChallenge`. The code is
 * useless without the verifier, which never leaves that extension.
 *
 * `agreed` is the person's click on the disclosure. Only such a code can connect a browser for
 * the first time; any other works solely for a browser already registered (checked when traded).
 */
export async function POST(request: Request) {
  if (!fromOwnPage(request)) return fail(403, "Open TrackMe to connect.");
  const body = (await request.json().catch(() => null)) as
    | { codeChallenge?: unknown; agreed?: unknown; userId?: unknown }
    | null;
  const challenge = validateChallenge(body?.codeChallenge);
  if (!challenge) return fail(400, "Could not connect. Please try again.");

  const who = await signedIn(request);
  if (who.down) return fail(503, UNAVAILABLE);
  if (!who.user || !who.website) return fail(401, "Sign in first.");
  if (!who.eligible) return fail(403, "This account does not use activity tracking.");

  const agreed = body?.agreed === true;
  // The agreement names who read the text, so it cannot land on an account signed in since.
  if (agreed && body?.userId !== who.user.id) return fail(400, "Read and agree to what TrackMe records first.");

  const admin = createAdminClient();
  if (!admin) return fail(503, UNAVAILABLE);
  const limit = await withinRateLimits(admin, [
    { key: rateKey("ext-grant:user", who.user.id), ...RATE_LIMITS.extensionGrantPerUser },
  ]);
  if (!limit.allowed) return fail(limit.status === "limited" ? 429 : 503, rateLimitMessage(limit));

  if (agreed && !who.user.app_metadata?.tracking_consent_at) {
    // The record of the first agreement. app_metadata: only the server can write it.
    const { error } = await admin.auth.admin.updateUserById(who.user.id, {
      app_metadata: { tracking_consent_at: new Date().toISOString() },
    });
    if (error) return fail(500, "Could not connect. Please try again.");
  }

  const code = generateAuthCode();
  const { error } = await admin.from("extension_pairing_codes").insert({
    user_id: who.user.id,
    code_hash: hashAuthCode(code, challenge, agreed ? WEB_GRANT_APPROVED : WEB_GRANT),
    expires_at: new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString(),
  });
  if (error) return fail(500, "Could not connect. Please try again.");
  return NextResponse.json({ code }, { headers: NO_STORE });
}
