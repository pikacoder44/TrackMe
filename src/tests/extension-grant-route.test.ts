import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  user: null as null | { id: string; app_metadata: Record<string, unknown> },
  authError: null as null | { name: string; status?: number; message: string },
  amr: "password",
  role: "member",
  approval: "approved",
  team: "o1" as string | null,
  inserted: [] as Record<string, unknown>[],
  updated: [] as unknown[],
  revoked: [] as unknown[],
  deleted: [] as unknown[][],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: s.user }, error: s.authError }),
      getClaims: async () => ({ data: { claims: { amr: [{ method: s.amr }] } }, error: null }),
    },
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({
  resolveUserSystemRole: async () => ({ role: s.role, approvalStatus: s.approval, organizationId: s.team, isPendingSignup: false }),
}));
vi.mock("@/lib/rate-limit", () => ({
  RATE_LIMITS: { extensionGrantPerUser: {} },
  rateKey: () => "k",
  rateLimitMessage: () => "slow down",
  withinRateLimits: async () => ({ allowed: true }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1" } } }),
      admin: {
        updateUserById: async (...args: unknown[]) => (s.updated.push(args), { error: null }),
        signOut: async (...args: unknown[]) => (s.revoked.push(args), { error: null }),
      },
    },
    from: () => ({
      insert: async (row: Record<string, unknown>) => (s.inserted.push(row), { error: null }),
      delete: () => {
        const filters: unknown[] = [];
        const q = {
          eq: (...f: unknown[]) => (filters.push(f), q),
          is: () => q,
          then: (resolve: (v: unknown) => void) => (s.deleted.push(filters), resolve({ error: null })),
        };
        return q;
      },
    }),
  }),
}));

import { GET, POST } from "@/app/api/v1/extension/grant/route";
import { POST as PAIR } from "@/app/api/v1/extension/pair/route";
import { POST as REVOKE } from "@/app/api/v1/extension/revoke/route";
import { WEB_GRANT, WEB_GRANT_APPROVED, hashAuthCode } from "@/lib/extension-oauth";

const challenge = "c".repeat(43);
const own = { origin: "https://trackme.test", host: "trackme.test" };
const get = (headers: Record<string, string> = {}) =>
  GET(new Request("https://trackme.test/api/v1/extension/grant", { headers }));
const post = (body: object, headers: Record<string, string> = {}, route: (r: Request) => Promise<Response> = POST) =>
  route(new Request("https://trackme.test", { method: "POST", headers: { ...own, ...headers }, body: JSON.stringify(body) }));
/** Both ways the website hands out a code. */
const issuers = {
  grant: (headers?: Record<string, string>) => post({ codeChallenge: challenge }, headers),
  pair: (headers?: Record<string, string>) => post({ agreed: true }, headers, PAIR),
};

beforeEach(() => {
  Object.assign(s, {
    user: { id: "u1", app_metadata: {} },
    authError: null,
    amr: "password",
    role: "member",
    approval: "approved",
    team: "o1",
  });
  s.inserted.length = s.updated.length = s.revoked.length = s.deleted.length = 0;
});

describe.each(Object.entries(issuers))("%s route: who may get a code", (_name, issue) => {
  it("a website sign-in", async () => {
    expect((await issue()).status).toBe(200);
    expect(s.inserted[0].user_id).toBe("u1");
  });

  it("never a bearer token, an extension session, another site or a stranger", async () => {
    expect((await issue({ authorization: "Bearer stolen" })).status).toBeGreaterThanOrEqual(401);
    expect((await issue({ origin: "https://evil.test" })).status).toBe(403);
    expect((await issue({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    s.amr = "otp"; // an extension token sent as the cookie
    expect((await issue()).status).toBeGreaterThanOrEqual(401);
    s.user = null;
    expect((await issue()).status).toBe(401);
    expect(s.inserted).toHaveLength(0);
    expect(s.updated).toHaveLength(0);
  });
});

describe("grant route", () => {
  it("refuses other roles, unapproved and removed members", async () => {
    for (const change of [{ role: "manager" }, { role: "super_admin" }, { approval: "pending" }, { approval: "rejected" }, { team: null }]) {
      Object.assign(s, { role: "member", approval: "approved", team: "o1" }, change);
      expect((await post({ codeChallenge: challenge })).status).toBe(403);
    }
    expect(s.inserted).toHaveLength(0);
  });

  it("marks a code as approved only for the account that read the text and clicked", async () => {
    expect((await post({ codeChallenge: challenge, agreed: true, userId: "u2" })).status).toBe(400);
    expect(s.updated).toHaveLength(0);
    const plain = await (await post({ codeChallenge: challenge })).json();
    const approved = await (await post({ codeChallenge: challenge, agreed: true, userId: "u1" })).json();
    expect(s.inserted.map((r) => r.code_hash)).toEqual([
      hashAuthCode(plain.code, challenge, WEB_GRANT),
      hashAuthCode(approved.code, challenge, WEB_GRANT_APPROVED),
    ]);
    expect(s.updated).toEqual([["u1", { app_metadata: { tracking_consent_at: expect.any(String) } }]]);
    expect(JSON.stringify(s.inserted)).not.toContain(approved.code);
  });

  it("tells signed out apart from an outage", async () => {
    s.user = null;
    expect(await (await get()).json()).toEqual({ userId: null, eligible: false });
    for (const error of [
      { name: "AuthRetryableFetchError", message: "fetch failed" },
      { name: "AuthApiError", status: 429, message: "rate limited" },
    ]) {
      s.authError = error;
      expect((await get()).status).toBe(503);
    }
  });
});

describe("revoke route", () => {
  const revoke = (body: object, token?: string) =>
    post(body, token ? { authorization: `Bearer ${token}` } : {}, REVOKE);

  it("ends only the session of the token sent", async () => {
    await revoke({}, "t1");
    await revoke({});
    expect(s.revoked).toEqual([["t1", "local"]]);
    expect(s.deleted).toHaveLength(0);
  });

  it("removes the browser on Disconnect, for the token's own account", async () => {
    expect((await revoke({ deviceKey: "k".repeat(43) }, "t1")).status).toBe(204);
    expect(s.deleted[0][0]).toEqual(["user_id", "u1"]);
    expect(s.revoked).toHaveLength(1);
  });
});
