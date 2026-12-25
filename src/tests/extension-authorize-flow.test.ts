import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { user_id: string; code_hash: string; expires_at: string; used_at: string | null };

const h = vi.hoisted(() => ({
  rows: [] as Array<{ user_id: string; code_hash: string; expires_at: string; used_at: string | null }>,
  user: null as null | { id: string; email: string },
  rateAllowed: true,
  mintFails: false,
  amr: "password",
  rateCalls: [] as string[],
}));

class Redirected extends Error {
  constructor(public to: string) {
    super(to);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "192.0.2.1" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: h.user } }),
      getClaims: async () => ({ data: { claims: { amr: [{ method: h.amr }] } }, error: null }),
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (_fn: string, args: { p_key: string }) => {
      h.rateCalls.push(args.p_key);
      return { data: { allowed: h.rateAllowed, retry_after_seconds: 7 }, error: null };
    },
    from: () => ({
      select: () => {
        const filters: Array<(r: Row) => boolean> = [];
        const q = {
          eq: (k: keyof Row, v: unknown) => (filters.push((r) => r[k] === v), q),
          then: (resolve: (v: unknown) => void) =>
            resolve({ data: h.rows.filter((r) => filters.every((f) => f(r))), error: null }),
        };
        return q;
      },
      insert: async (row: { user_id: string; code_hash: string; expires_at: string }) => {
        if (h.rows.some((r) => r.code_hash === row.code_hash)) return { error: { code: "23505" } };
        h.rows.push({ used_at: null, ...row });
        return { error: null };
      },
      update: (patch: { used_at: string }) => {
        const filters: Array<(r: Row) => boolean> = [];
        const q = {
          eq: (k: keyof Row, v: unknown) => (filters.push((r) => r[k] === v), q),
          in: (k: keyof Row, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
          is: (k: keyof Row, v: unknown) => (filters.push((r) => r[k] === v), q),
          gt: (k: keyof Row, v: string) => (filters.push((r) => String(r[k]) > v), q),
          select: async () => {
            const hit = h.rows.filter((r) => filters.every((f) => f(r)));
            hit.forEach((r) => Object.assign(r, patch));
            return { data: hit.map((r) => ({ user_id: r.user_id, code_hash: r.code_hash })), error: null };
          },
        };
        return q;
      },
    }),
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@x.io` } }, error: null }),
        generateLink: async () => ({ data: { properties: { hashed_token: "th" } }, error: null }),
      },
    },
  }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      verifyOtp: async () =>
        h.mintFails
          ? { data: {}, error: { message: "boom" } }
          : { data: { session: { access_token: "AT", refresh_token: "RT", expires_at: 123 } }, error: null },
    },
  }),
}));

import { POST } from "@/app/api/v1/extension/authorize/token/route";
import { openToken } from "@/lib/extension-token";
import { decideExtensionConnection } from "@/app/extension/authorize/actions";
import { WEB_GRANT, WEB_GRANT_APPROVED, challengeFromVerifier, hashAuthCode, trustedRedirectOrigins } from "@/lib/extension-oauth";

const REDIRECT = `${trustedRedirectOrigins("")[0]}/trackme`;
const VERIFIER = "v".repeat(50);
const STATE = "state-1234567890";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: challengeFromVerifier(VERIFIER),
    redirect_uri: REDIRECT,
    state: STATE,
    decision: "allow",
    ...o,
  })) f.set(k, v);
  return f;
};
async function decide(o: Record<string, string> = {}) {
  try {
    await decideExtensionConnection(form(o));
  } catch (e) {
    if (e instanceof Redirected) return new URL(e.to, "http://app.test");
    throw e;
  }
  throw new Error("no redirect");
}
const token = (body: Record<string, unknown>) =>
  POST(new Request("http://t/api", { method: "POST", body: JSON.stringify(body) }));

async function issueCode(user = "u1") {
  h.user = { id: user, email: `${user}@x.io` };
  const to = await decide();
  return to.searchParams.get("code")!;
}

beforeEach(() => {
  h.rows = [];
  h.user = null;
  h.rateAllowed = true;
  h.mintFails = false;
  h.amr = "password";
  h.rateCalls = [];
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://x";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "k";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
});

describe("consent decision", () => {
  it("allows: redirects to the extension with a code and the same state, storing only a hash", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    const to = await decide();
    expect(to.origin + to.pathname).toBe(REDIRECT);
    const code = to.searchParams.get("code")!;
    expect(code.length).toBeGreaterThanOrEqual(40);
    expect(to.searchParams.get("state")).toBe(STATE);
    expect(h.rows).toHaveLength(1);
    expect(JSON.stringify(h.rows)).not.toContain(code);
    expect(h.rows[0].code_hash).toBe(hashAuthCode(code, challengeFromVerifier(VERIFIER), REDIRECT));
    expect(h.rows[0].user_id).toBe("u1");
    const ttl = Date.parse(h.rows[0].expires_at) - Date.now();
    expect(ttl).toBeGreaterThan(30_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it("takes the account from the session, never from the form", async () => {
    h.user = { id: "real", email: "r@x.io" };
    await decide({ user_id: "attacker", organization_id: "other" });
    expect(h.rows[0].user_id).toBe("real");
  });

  it("cancel redirects with access_denied and issues nothing", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    const to = await decide({ decision: "deny" });
    expect(to.searchParams.get("error")).toBe("access_denied");
    expect(to.searchParams.get("state")).toBe(STATE);
    expect(h.rows).toHaveLength(0);
  });

  it("refuses a redirect address that is not on the list, without redirecting there", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    for (const redirect_uri of ["https://evil.example/trackme", "http://x.chromiumapp.org/trackme"]) {
      const to = await decide({ redirect_uri });
      expect(to.pathname).toBe("/extension/authorize");
      expect(to.host).toBe("app.test");
    }
    expect(h.rows).toHaveLength(0);
  });

  it("refuses a missing or non-S256 challenge", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    expect((await decide({ code_challenge_method: "plain" })).pathname).toBe("/extension/authorize");
    expect((await decide({ code_challenge: "" })).pathname).toBe("/extension/authorize");
    expect(h.rows).toHaveLength(0);
  });

  it("requires a signed-in person", async () => {
    expect((await decide()).pathname).toBe("/login");
    expect(h.rows).toHaveLength(0);
  });

  it("refuses an extension session, whether sent as the cookie or not", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    h.amr = "otp";
    expect((await decide()).pathname).toBe("/login");
    expect(h.rows).toHaveLength(0);
  });

  it("rate limits approvals per person", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    h.rateAllowed = false;
    const to = await decide();
    expect(to.searchParams.get("error")).toBe("temporarily_unavailable");
    expect(h.rows).toHaveLength(0);
    expect(h.rateCalls[0]).toMatch(/^ext-authorize:user:/);
    expect(h.rateCalls[0]).not.toContain("u1");
  });
});

describe("token exchange", () => {
  const exchange = (code: string, extra: Record<string, unknown> = {}) =>
    token({ code, codeVerifier: VERIFIER, redirectUri: REDIRECT, ...extra });

  it("trades a valid code and verifier for a session", async () => {
    const code = await issueCode();
    const res = await exchange(code);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const session = await res.json();
    expect(openToken("access", session.accessToken)).toBe("AT");
    expect(openToken("refresh", session.refreshToken)).toBe("RT");
    expect(session.expiresAt).toBe(123);
  });

  it("works once: a second use of the same code fails", async () => {
    const code = await issueCode();
    expect((await exchange(code)).status).toBe(200);
    expect((await exchange(code)).status).toBe(400);
  });

  it("two simultaneous exchanges of one code yield one session", async () => {
    const code = await issueCode();
    const results = await Promise.all([exchange(code), exchange(code)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it("fails with the wrong verifier, and the code stays unused", async () => {
    const code = await issueCode();
    const res = await exchange(code, { codeVerifier: "w".repeat(50) });
    expect(res.status).toBe(400);
    expect(h.rows[0].used_at).toBeNull();
  });

  it("fails when the redirect address differs from the one the code was issued for", async () => {
    const code = await issueCode();
    const other = `${trustedRedirectOrigins("")[1]}/trackme`;
    expect((await exchange(code, { redirectUri: other })).status).toBe(400);
    expect((await exchange(code, { redirectUri: "https://evil.example/trackme" })).status).toBe(400);
  });

  it("fails after the code expires", async () => {
    const code = await issueCode();
    h.rows[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await exchange(code)).status).toBe(400);
  });

  it("rejects malformed and missing fields without touching the database", async () => {
    const code = await issueCode();
    for (const body of [{}, { code }, { code, codeVerifier: VERIFIER }, { code: "short", codeVerifier: VERIFIER, redirectUri: REDIRECT }, { code, codeVerifier: "tiny", redirectUri: REDIRECT }]) {
      expect((await token(body)).status).toBe(400);
    }
    expect(h.rows[0].used_at).toBeNull();
    expect((await POST(new Request("http://t/api", { method: "POST", body: "not json" }))).status).toBe(400);
  });

  it("is rate limited per address before any code is checked", async () => {
    const code = await issueCode();
    h.rateAllowed = false;
    const res = await exchange(code);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("7");
    expect(h.rows[0].used_at).toBeNull();
  });

  it("a manual pairing code hash can never be redeemed here", async () => {
    h.rows.push({ user_id: "u9", code_hash: (await import("@/lib/extension-pairing")).hashPairingCode("ABCDEFGH"), expires_at: new Date(Date.now() + 60_000).toISOString(), used_at: null });
    expect((await exchange("ABCDEFGH".repeat(4))).status).toBe(400);
  });

  it("reports a failure to mint a session without leaking details", async () => {
    const code = await issueCode();
    h.mintFails = true;
    const res = await exchange(code);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toMatch(/boom/);
  });
});

describe("automatic connection: which browser may", () => {
  const KEY = "k".repeat(43);
  const ORIGIN = "chrome-extension://okgjcdhmldmbigdggphijoagcbmkdifb";
  let n = 0;
  async function trade(user: string, kind: string, deviceKey: string = KEY) {
    const code = `${"c".repeat(30)}${++n}`;
    h.rows.push({
      user_id: user,
      code_hash: hashAuthCode(code, challengeFromVerifier(VERIFIER), kind),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      used_at: null,
    });
    const res = await POST(
      new Request("http://t/api", {
        method: "POST",
        headers: { origin: ORIGIN },
        body: JSON.stringify({ grant: "web", code, codeVerifier: VERIFIER, deviceKey }),
      }),
    );
    return res.status;
  }

  it("never connects a browser nobody clicked for, such as a reinstalled one", async () => {
    expect(await trade("u1", WEB_GRANT)).toBe(403);
    expect(await trade("u1", WEB_GRANT_APPROVED)).toBe(200);
    expect(await trade("u1", WEB_GRANT)).toBe(200);
    expect(await trade("u1", WEB_GRANT, "n".repeat(43))).toBe(403);
  });

  it("registers a browser for one account only", async () => {
    expect(await trade("u1", WEB_GRANT_APPROVED)).toBe(200);
    expect(await trade("u2", WEB_GRANT)).toBe(403);
  });

  it("keeps only a hash of the device key, in a row no code exchange can use", async () => {
    await trade("u1", WEB_GRANT_APPROVED);
    expect(JSON.stringify(h.rows)).not.toContain(KEY);
    expect(h.rows.every((r) => r.used_at !== null)).toBe(true);
  });

  it("requires a device key", async () => {
    expect(await trade("u1", WEB_GRANT_APPROVED, "short")).toBe(400);
  });
});
