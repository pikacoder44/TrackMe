import { createHash, webcrypto } from "node:crypto";
import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";
import { challengeFromVerifier, validateChallenge, validateState, validateVerifier } from "@/lib/extension-oauth";

const require = createRequire(import.meta.url);
const { createBrowserConnector, parseAuthorizeResult } = require("../../extension/sync-engine.js") as {
  createBrowserConnector: (deps: unknown) => { connect: () => Promise<{ ok: boolean; reason?: string; error?: string }> };
  parseAuthorizeResult: (url: string, expected: { redirectUri: string; state: string }) => { ok: boolean; reason?: string; code?: string };
};

const REDIRECT = "https://okgjcdhmldmbigdggphijoagcbmkdifb.chromiumapp.org/trackme";
const SERVER = "https://trackme.test";

function setup(opts: {
  flow?: (url: URL) => string | Promise<string>;
  token?: () => Response | Promise<Response>;
  store?: Record<string, unknown>;
} = {}) {
  const store: Record<string, unknown> = { authToken: "old", refreshToken: "oldr", ...opts.store };
  const seen = { authorizeUrl: null as URL | null, tokenBody: null as null | Record<string, string>, flows: 0, fetches: 0 };
  const connector = createBrowserConnector({
    identity: {
      getRedirectURL: (p: string) => `https://okgjcdhmldmbigdggphijoagcbmkdifb.chromiumapp.org/${p}`,
      launchWebAuthFlow: async ({ url, interactive }: { url: string; interactive: boolean }) => {
        expect(interactive).toBe(true);
        seen.flows++;
        seen.authorizeUrl = new URL(url);
        if (!opts.flow) throw new Error("The user did not approve access.");
        return opts.flow(seen.authorizeUrl);
      },
    },
    crypto: webcrypto,
    fetch: async (_url: string, init: { body: string }) => {
      seen.fetches++;
      seen.tokenBody = JSON.parse(init.body);
      return opts.token ? opts.token() : new Response(JSON.stringify({ accessToken: "AT", refreshToken: "RT", expiresAt: 99 }), { status: 200 });
    },
    getStorage: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, store[k]])),
    setStorage: async (items: Record<string, unknown>) => void Object.assign(store, items),
    defaultServerUrl: SERVER,
  });
  return { connector, store, seen };
}
const approve = (url: URL, extra = "") =>
  `${url.searchParams.get("redirect_uri")}?code=${"c".repeat(43)}&state=${url.searchParams.get("state")}${extra}`;

describe("browser sign-in request", () => {
  it("sends a valid S256 challenge, state and redirect to the consent page", async () => {
    const { connector, seen } = setup({ flow: (u) => approve(u) });
    await connector.connect();
    const u = seen.authorizeUrl!;
    expect(u.origin + u.pathname).toBe(`${SERVER}/extension/authorize`);
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(validateChallenge(u.searchParams.get("code_challenge"))).toBeTruthy();
    expect(validateState(u.searchParams.get("state"))).toBeTruthy();
  });

  it("the verifier it later sends matches the challenge it first sent (server-side S256)", async () => {
    const { connector, seen } = setup({ flow: (u) => approve(u) });
    expect(await connector.connect()).toEqual({ ok: true });
    const verifier = seen.tokenBody!.codeVerifier;
    expect(validateVerifier(verifier)).toBeTruthy();
    expect(challengeFromVerifier(verifier)).toBe(seen.authorizeUrl!.searchParams.get("code_challenge"));
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(seen.authorizeUrl!.searchParams.get("code_challenge"));
    expect(seen.tokenBody).toMatchObject({ code: "c".repeat(43), redirectUri: REDIRECT });
  });

  it("uses a new verifier and state every time", async () => {
    const a = setup({ flow: (u) => approve(u) });
    const b = setup({ flow: (u) => approve(u) });
    await a.connector.connect();
    await b.connector.connect();
    expect(a.seen.tokenBody!.codeVerifier).not.toBe(b.seen.tokenBody!.codeVerifier);
    expect(a.seen.authorizeUrl!.searchParams.get("state")).not.toBe(b.seen.authorizeUrl!.searchParams.get("state"));
  });

  it("uses the configured server address", async () => {
    const { connector, seen } = setup({ flow: (u) => approve(u), store: { serverUrl: "https://other.test/" } });
    await connector.connect();
    expect(seen.authorizeUrl!.origin).toBe("https://other.test");
  });
});

describe("browser sign-in result", () => {
  it("stores the session and keeps the offline queue", async () => {
    const { connector, store } = setup({ flow: (u) => approve(u), store: { eventQueue: [{ idempotency_key: "k" }] } });
    expect(await connector.connect()).toEqual({ ok: true });
    expect(store).toMatchObject({ authToken: "AT", refreshToken: "RT", tokenExpiresAt: 99 });
    expect(store.eventQueue).toHaveLength(1);
  });

  it("rejects a wrong state and never contacts the token endpoint", async () => {
    const { connector, seen, store } = setup({ flow: () => `${REDIRECT}?code=${"c".repeat(43)}&state=forged` });
    expect(await connector.connect()).toMatchObject({ ok: false, reason: "failed" });
    expect(seen.fetches).toBe(0);
    expect(store.authToken).toBe("old");
  });

  it("rejects a result that did not come back to the extension's own address", async () => {
    const { connector, seen } = setup({ flow: (u) => `https://evil.example/trackme?code=${"c".repeat(43)}&state=${u.searchParams.get("state")}` });
    expect(await connector.connect()).toMatchObject({ ok: false });
    expect(seen.fetches).toBe(0);
  });

  it("treats Cancel as a clean refusal and keeps the old connection", async () => {
    const { connector, store } = setup({ flow: (u) => `${REDIRECT}?error=access_denied&state=${u.searchParams.get("state")}` });
    expect(await connector.connect()).toEqual({ ok: false, reason: "denied" });
    expect(store.authToken).toBe("old");
  });

  it("closing the window is reported as cancelled, not as an error", async () => {
    const { connector, store } = setup();
    expect(await connector.connect()).toEqual({ ok: false, reason: "cancelled" });
    expect(store.authToken).toBe("old");
  });

  it("a failed exchange keeps the old connection and shows the server's plain message", async () => {
    const { connector, store } = setup({
      flow: (u) => approve(u),
      token: () => new Response(JSON.stringify({ error: "That sign-in has expired." }), { status: 400 }),
    });
    expect(await connector.connect()).toEqual({ ok: false, reason: "failed", error: "That sign-in has expired." });
    expect(store.authToken).toBe("old");
  });

  it("a network failure during the exchange is reported, not thrown", async () => {
    const { connector } = setup({ flow: (u) => approve(u), token: () => { throw new TypeError("Failed to fetch"); } });
    expect(await connector.connect()).toEqual({ ok: false, reason: "network" });
  });

  it("two clicks open one window", async () => {
    let release: (v: string) => void = () => {};
    const gate = new Promise<string>((r) => (release = r));
    const { connector, seen } = setup({ flow: async (u) => `${await gate}?code=${"c".repeat(43)}&state=${u.searchParams.get("state")}` });
    const first = connector.connect();
    const second = connector.connect();
    release(REDIRECT);
    expect(await first).toEqual(await second);
    expect(seen.flows).toBe(1);
  });
});

describe("parseAuthorizeResult", () => {
  const expected = { redirectUri: REDIRECT, state: "s".repeat(22) };
  it("accepts a matching result and refuses mismatches, garbage and a missing code", () => {
    expect(parseAuthorizeResult(`${REDIRECT}?code=abc&state=${expected.state}`, expected)).toEqual({ ok: true, code: "abc" });
    expect(parseAuthorizeResult(`${REDIRECT}?state=${expected.state}`, expected).ok).toBe(false);
    expect(parseAuthorizeResult(`${REDIRECT}x?code=abc&state=${expected.state}`, expected).ok).toBe(false);
    expect(parseAuthorizeResult("garbage", expected).ok).toBe(false);
    expect(parseAuthorizeResult(`${REDIRECT}?code=abc`, expected).ok).toBe(false);
  });
});

void vi;
