import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";

/**
 * The extension never holds a Supabase token. It gets the token encrypted by this server
 * (`tmx1.<public sub and exp>.<ciphertext>`), which Supabase Auth, the database API and
 * every other route refuse. Only the routes that call openToken/extensionCaller can use
 * it, so what a stolen one can do is what those routes do.
 *
 * The key is derived from the service-role key, which never leaves the server. Rotating
 * that key ends every extension session; they connect again.
 */
type Kind = "access" | "refresh";
const PREFIX = "tmx1.";

function key() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return secret ? Buffer.from(hkdfSync("sha256", secret, "", "trackme extension token v1", 32)) : null;
}

/** `claims` is what the extension may read; the kind and claims are authenticated with the token. */
export function sealToken(kind: Kind, token: string, claims: object = {}): string | null {
  const secret = key();
  if (!secret) return null;
  const shown = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret, iv).setAAD(Buffer.from(`${kind}.${shown}`));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `${PREFIX}${shown}.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url")}`;
}

/** The Supabase token inside, or null for anything this server did not seal as `kind`. */
export function openToken(kind: Kind, value: string): string | null {
  const secret = key();
  if (!secret || !value.startsWith(PREFIX)) return null;
  const [shown, sealed] = value.slice(PREFIX.length).split(".");
  try {
    const bytes = Buffer.from(sealed, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(`${kind}.${shown}`))
      .setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** A Supabase session as the extension receives it. */
export function sealSession(session: { access_token: string; refresh_token: string; expires_at?: number }) {
  let sub: unknown;
  try {
    sub = JSON.parse(Buffer.from(session.access_token.split(".")[1], "base64url").toString()).sub;
  } catch {}
  const accessToken = sealToken("access", session.access_token, { sub, exp: session.expires_at });
  const refreshToken = sealToken("refresh", session.refresh_token);
  return accessToken && refreshToken ? { accessToken, refreshToken, expiresAt: session.expires_at } : null;
}

export const bearerToken = (request: Request) =>
  /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim() ?? null;

/**
 * For the routes the extension calls: a database client and a request that carry the
 * token inside. Anything else (the website's cookie) passes through unchanged.
 */
export async function extensionCaller(request: Request) {
  const sealed = bearerToken(request);
  const token = sealed ? openToken("access", sealed) : null;
  if (!token) return { supabase: await createClient(), request };
  const headers = new Headers(request.headers);
  headers.set("authorization", `Bearer ${token}`);
  return { supabase: await createClient(token), request: new Request(request.url, { headers }) };
}
