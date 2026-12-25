import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sealSession } from "@/lib/extension-token";

export interface MintedSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number | undefined;
}

/**
 * Makes a Supabase session for an account the server has already verified (a consumed
 * one-time code) and seals it: see lib/extension-token.ts. No password is involved.
 * Returns null on failure.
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
  return sealSession(session);
}
