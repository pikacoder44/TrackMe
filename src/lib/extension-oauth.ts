import { createHash, randomBytes } from "node:crypto";

/**
 * Browser sign-in for the extension (authorization code flow with PKCE).
 *
 * The extension opens /extension/authorize in a browser window. A signed-in person
 * allows the connection, the server hands the extension a one-time code through a
 * redirect, and the extension trades it for a session together with the secret it
 * made up at the start (the PKCE verifier).
 *
 * The code is bound to the account, the PKCE challenge and the redirect address by
 * storing `hash(code, challenge, redirect)` as the lookup key. Presenting the code
 * with any other verifier or redirect finds nothing, so it fails like an unknown code.
 */

/** Short on purpose: the extension exchanges the code a moment after the redirect. */
export const AUTH_CODE_TTL_MS = 60 * 1000;

/** The only path the extension redirects to. */
export const REDIRECT_PATH = "/trackme";

// Pinned by the public key in extension/manifest.json, so every install of the
// Chrome, Edge or Brave build has the same id.
const CHROME_EXTENSION_ID = "okgjcdhmldmbigdggphijoagcbmkdifb";
// Firefox derives the host from SHA-1 of the add-on id in the manifest.
const FIREFOX_REDIRECT_HOST = "53fc7da0d671dee1caddc2609c73755569d19ead.extensions.allizom.org";

/**
 * Origins the server may redirect an authorization code to. Anything else is refused,
 * so a code can never be sent to a page an attacker controls. Add more with
 * EXTENSION_REDIRECT_ORIGINS (comma separated, https only), e.g. a store-assigned id.
 */
export function trustedRedirectOrigins(extra: string | undefined = process.env.EXTENSION_REDIRECT_ORIGINS): string[] {
  const configured = (extra || "")
    .split(",")
    .map((value) => value.trim().replace(/\/+$/, ""))
    .filter((value) => /^https:\/\/[a-z0-9.-]+$/.test(value));
  return [
    `https://${CHROME_EXTENSION_ID}.chromiumapp.org`,
    `https://${FIREFOX_REDIRECT_HOST}`,
    ...configured,
  ];
}

/** The exact redirect address, or null when it is not on the list. */
export function validateRedirectUri(value: unknown, origins = trustedRedirectOrigins()): string | null {
  if (typeof value !== "string" || value.length > 200) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== REDIRECT_PATH) return null;
  if (!origins.includes(url.origin)) return null;
  return `${url.origin}${REDIRECT_PATH}`;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** A SHA-256 challenge is 43 base64url characters. Only S256 is supported. */
export function validateChallenge(value: unknown): string | null {
  return typeof value === "string" && value.length === 43 && BASE64URL.test(value) ? value : null;
}

export function validateVerifier(value: unknown): string | null {
  return typeof value === "string" && value.length >= 43 && value.length <= 128 && /^[A-Za-z0-9._~-]+$/.test(value)
    ? value
    : null;
}

export function validateState(value: unknown): string | null {
  return typeof value === "string" && value.length >= 8 && value.length <= 128 && /^[A-Za-z0-9._~-]+$/.test(value)
    ? value
    : null;
}

export function challengeFromVerifier(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export interface AuthorizeParams {
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

/** Reads and checks everything the authorize page and its actions accept. Null means refuse. */
export function parseAuthorizeParams(get: (name: string) => string | null | undefined): AuthorizeParams | null {
  if (get("response_type") !== "code" || get("code_challenge_method") !== "S256") return null;
  const redirectUri = validateRedirectUri(get("redirect_uri"));
  const state = validateState(get("state"));
  const codeChallenge = validateChallenge(get("code_challenge"));
  return redirectUri && state && codeChallenge ? { redirectUri, state, codeChallenge } : null;
}

export function generateAuthCode(): string {
  return randomBytes(32).toString("base64url");
}

/** Lookup key stored instead of the code. The prefix keeps it apart from manual pairing codes. */
export function hashAuthCode(code: string, challenge: string, redirectUri: string): string {
  return createHash("sha256").update(`pkce\n${code}\n${challenge}\n${redirectUri}`).digest("hex");
}

/** Binds a code issued to the signed-in website page. Never a valid redirect address, so the two flows cannot mix. */
export const WEB_GRANT = "web-grant";
/** The same, after the person's click on the disclosure: it may register a new browser. */
export const WEB_GRANT_APPROVED = "web-grant-approved";

/** The browser sets Origin on an extension's requests; a web page cannot claim one of these. */
export function trustedExtensionOrigin(origin: string | null, origins = trustedRedirectOrigins()): boolean {
  if (!origin) return false;
  // Firefox gives every install a random address, so only the scheme can be checked.
  if (/^moz-extension:\/\/[0-9a-f-]{36}$/.test(origin)) return true;
  const id = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin)?.[1];
  return !!id && origins.includes(`https://${id}.chromiumapp.org`);
}

/** Where the browser is sent after the person decides. */
export function redirectWithResult(redirectUri: string, params: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/**
 * Where to go after signing in when sent here by the extension. Only the extension
 * consent page is allowed, as a relative path, so this can never be an open redirect.
 */
export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 600) return null;
  return /^\/extension\/authorize\?[A-Za-z0-9_%.~=&-]+$/.test(value) ? value : null;
}
