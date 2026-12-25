import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { classifyRefreshError } from "@/lib/extension-refresh";
import { withdrawTrackingConsent } from "@/lib/extension-consent";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { decideTracking } from "@/lib/tracking-access";
import { RATE_LIMITS, rateKey, rateLimitMessage, withinRateLimits } from "@/lib/rate-limit";
import {
  AUTH_CODE_TTL_MS,
  WEB_GRANT,
  generateAuthCode,
  hashAuthCode,
  validateChallenge,
} from "@/lib/extension-oauth";

/**
 * Automatic extension connection, website side. Only a website sign-in counts: the cookie, never a
 * bearer header, and a session that began with a password. Extension sessions begin with a one-time
 * token, so one of them copied into a cookie cannot create more.
 */
const NO_STORE = { "Cache-Control": "no-store" };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE });
const UNAVAILABLE = "Connecting is not available right now.";

/**
 * createClient() passes an Authorization header on to Supabase, which would then accept a bearer
 * token in place of the cookie. A request carrying one is refused outright.
 */
const hasToken = (request: Request) => request.headers.has("authorization");

/** The signed-in person. `down` keeps an outage from looking like a sign-out. */
async function signedIn() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  // Only a definite refusal counts as signed out: a rate limit or outage must not disconnect anyone.
  if (error && classifyRefreshError(error) === "transient") return { down: true as const };
  const user = data?.user ?? null;
  if (!user) return { down: false as const, user: null, eligible: false, website: false };
  const { data: verified, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !verified) return { down: true as const };
  const website = Boolean(verified.claims.amr?.some((m) => typeof m !== "string" && m.method === "password"));
  const role = await resolveUserSystemRole(supabase, user);
  // Only employees who may be tracked right now: not pending, rejected or removed from their team.
  const eligible = website && role.role === "member" && decideTracking(role).canTrack;
  return { down: false as const, user, eligible, website };
}

export async function GET(request: Request) {
  if (hasToken(request)) return fail(401, "Sign in first.");
  const who = await signedIn();
  if (who.down) return fail(503, UNAVAILABLE);
  return NextResponse.json(
    {
      userId: who.user?.id ?? null,
      eligible: who.eligible,
      consented: Boolean(who.user?.app_metadata?.tracking_consent_at),
    },
    { headers: NO_STORE },
  );
}

/** Same-origin pages only. The browser sets both headers; a page cannot forge them. */
function fromOwnPage(request: Request) {
  if (hasToken(request)) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(request.headers.get("origin") ?? "").host === host;
  } catch {
    return false;
  }
}

/**
 * Issues a 60 second, single use code for the extension that made `codeChallenge`. The code is
 * useless without the verifier, which never leaves that extension.
 */
export async function POST(request: Request) {
  if (!fromOwnPage(request)) return fail(403, "Open TrackMe to connect.");
  const body = (await request.json().catch(() => null)) as
    | { codeChallenge?: unknown; agreed?: unknown; userId?: unknown }
    | null;
  const challenge = validateChallenge(body?.codeChallenge);
  if (!challenge) return fail(400, "Could not connect. Please try again.");

  const who = await signedIn();
  if (who.down) return fail(503, UNAVAILABLE);
  if (!who.user) return fail(401, "Sign in first.");
  if (!who.eligible) return fail(403, "This account does not use activity tracking.");

  const consented = Boolean(who.user.app_metadata?.tracking_consent_at);
  // The agreement names who read the text, so it cannot land on an account signed in since.
  if (!consented && !(body?.agreed === true && body.userId === who.user.id)) return fail(400, "Read and agree to what TrackMe records first.");

  const admin = createAdminClient();
  if (!admin) return fail(503, UNAVAILABLE);
  const limit = await withinRateLimits(admin, [
    { key: rateKey("ext-grant:user", who.user.id), ...RATE_LIMITS.extensionGrantPerUser },
  ]);
  if (!limit.allowed) return fail(limit.status === "limited" ? 429 : 503, rateLimitMessage(limit));

  if (!consented) {
    // app_metadata: only the server can write it.
    const { error } = await admin.auth.admin.updateUserById(who.user.id, {
      app_metadata: { tracking_consent_at: new Date().toISOString() },
    });
    if (error) return fail(500, "Could not connect. Please try again.");
  }

  const code = generateAuthCode();
  const { error } = await admin.from("extension_pairing_codes").insert({
    user_id: who.user.id,
    code_hash: hashAuthCode(code, challenge, WEB_GRANT),
    expires_at: new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString(),
  });
  if (error) return fail(500, "Could not connect. Please try again.");
  return NextResponse.json({ code }, { headers: NO_STORE });
}

/** Disconnect could not reach the server at the time: the page passes it on. */
export async function DELETE(request: Request) {
  if (!fromOwnPage(request)) return fail(403, "Open TrackMe to continue.");
  const who = await signedIn();
  if (who.down) return fail(503, UNAVAILABLE);
  if (!who.user || !who.website) return fail(401, "Sign in first.");
  const admin = createAdminClient();
  if (!admin || !(await withdrawTrackingConsent(admin, who.user.id))) return fail(503, UNAVAILABLE);
  return new NextResponse(null, { status: 204 });
}
