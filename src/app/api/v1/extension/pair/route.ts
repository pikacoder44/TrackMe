import { NextResponse } from "next/server";
import { fromOwnPage, websiteSession } from "@/lib/website-session";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  PAIRING_TTL_MS,
  generatePairingCode,
  hashPairingCode,
} from "@/lib/extension-pairing";

/**
 * Step 1 of pairing: a signed-in person on the dashboard asks for a one-time
 * code and types it into the extension. Only a website sign-in counts (no extension
 * token, see lib/website-session.ts). Any signed-in account may pair, so
 * the extension can show the same pending/approved state as the dashboard.
 * Only the code hash is stored. No code is given unless the person agreed to the
 * activity disclosure, so this route cannot skip it, whatever extension build is used.
 */
export async function POST(request: Request) {
  if (!fromOwnPage(request)) {
    return NextResponse.json({ error: "Open TrackMe to get a code." }, { status: 403 });
  }
  const session = await websiteSession(request.headers);
  if (session.down) {
    return NextResponse.json({ error: "Pairing is not available right now." }, { status: 503 });
  }
  const { user, website } = session;
  if (!user || !website) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { agreed?: unknown } | null;
  if (body?.agreed !== true) {
    return NextResponse.json(
      { error: "Read and agree to what TrackMe records first." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Pairing is not available right now." },
      { status: 503 },
    );
  }

  // One live code per person.
  await admin
    .from("extension_pairing_codes")
    .delete()
    .eq("user_id", user.id)
    .is("used_at", null);

  const code = generatePairingCode();
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
  const { error } = await admin.from("extension_pairing_codes").insert({
    user_id: user.id,
    code_hash: hashPairingCode(code),
    expires_at: expiresAt,
  });
  if (error) {
    return NextResponse.json(
      { error: "Could not create a code. Please try again." },
      { status: 500 },
    );
  }

  return NextResponse.json({ code, expiresAt });
}
