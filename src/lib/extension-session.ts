import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface MintedSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number | undefined;
}

/**
 * Gives the extension a normal Supabase session for an account the server has already
 * verified (a consumed one-time code). No password is involved. Returns null on failure.
 */
export async function mintExtensionSession(
  admin: SupabaseClient,
  userId: string,
  url: string,
  anonKey: string,
): Promise<MintedSession | null> {
  const { data: userData, error: userError } = await admin.auth.admin.getUserById(userId);
  const email = userData?.user?.email;
  if (userError || !email) return null;

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash) return null;

  const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: verified, error: verifyError } = await anon.auth.verifyOtp({
    token_hash: tokenHash,
    type: "magiclink",
  });
  const session = verified?.session;
  if (verifyError || !session) return null;
  return { accessToken: session.access_token, refreshToken: session.refresh_token, expiresAt: session.expires_at };
}
