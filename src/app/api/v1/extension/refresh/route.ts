import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { classifyRefreshError } from "@/lib/extension-refresh";
import { openToken, sealSession } from "@/lib/extension-token";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

const SIGN_IN_AGAIN = { error: "Sign in again.", code: "reauthorize" };
const TRY_LATER = { error: "Could not refresh right now. Try again shortly.", code: "temporary" };
const retryLater = () =>
  NextResponse.json(TRY_LATER, { status: 503, headers: { "Retry-After": "30" } });

/**
 * Keeps the extension signed in using Supabase's own refresh tokens, sealed
 * (lib/extension-token.ts). A plain one, from before sealing, is answered sealed.
 *  200  a complete new session
 *  401  the refresh token is invalid or revoked: pair again
 *  503  a temporary problem: keep the stored token and retry
 * Supabase's own error text is never passed on.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const refreshToken = (body as { refreshToken?: unknown }).refreshToken;
  if (typeof refreshToken !== "string" || refreshToken.length < 10) {
    return NextResponse.json(SIGN_IN_AGAIN, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return retryLater();

  try {
    const anon = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await anon.auth.refreshSession({
      refresh_token: openToken("refresh", refreshToken) ?? refreshToken,
    });
    if (error) {
      if (classifyRefreshError(error) === "invalid") {
        return NextResponse.json(SIGN_IN_AGAIN, { status: 401 });
      }
      console.error("[extension refresh] temporary failure", error.name, error.status);
      return retryLater();
    }
    const session = data.session;
    if (!session?.access_token || !session.refresh_token) return retryLater();

    const sealed = sealSession(session);
    if (!sealed) return retryLater();

    return NextResponse.json(
      { ...sealed, expiresAt: sealed.expiresAt ?? null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[extension refresh] unexpected failure", err instanceof Error ? err.name : "unknown");
    return retryLater();
  }
}
