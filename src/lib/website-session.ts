import { createClient } from "@/lib/supabase/server";
import { classifyRefreshError } from "@/lib/extension-refresh";

/**
 * Who is signed in on the website, for the routes that can start an extension session.
 *
 * Only a website sign-in counts: the cookie, never a bearer header (createClient() would pass
 * one on to Supabase), and a session that began with a password. Extension sessions begin with a
 * one-time token, so an extension token copied into a cookie cannot create more of them.
 * `down` keeps an outage or a rate limit from looking like a sign-out.
 */
export async function websiteSession(headers: Pick<Headers, "has">) {
  const supabase = await createClient();
  const nobody = { down: false as const, supabase, user: null, website: false };
  if (headers.has("authorization")) return nobody;
  const { data, error } = await supabase.auth.getUser();
  if (error && classifyRefreshError(error) === "transient") return { down: true as const };
  if (!data?.user) return nobody;
  const { data: verified, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !verified) return { down: true as const };
  const website = Boolean(verified.claims.amr?.some((m) => typeof m !== "string" && m.method === "password"));
  return { down: false as const, supabase, user: data.user, website };
}

/** Same-origin pages only. The browser sets both headers; a page cannot forge them. */
export function fromOwnPage(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(request.headers.get("origin") ?? "").host === host;
  } catch {
    return false;
  }
}
