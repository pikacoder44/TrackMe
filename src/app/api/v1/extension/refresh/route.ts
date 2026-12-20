import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

/** Keeps the extension signed in using Supabase's own refresh tokens. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const refreshToken = (body as { refreshToken?: unknown }).refreshToken;
  if (typeof refreshToken !== "string" || refreshToken.length < 10) {
    return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json({ error: "Try again later." }, { status: 503 });
  }

  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await anon.auth.refreshSession({
    refresh_token: refreshToken,
  });
  if (error || !data.session) {
    return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  }

  return NextResponse.json({
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at,
  });
}
