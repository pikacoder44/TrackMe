import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  user: null as null | { id: string; app_metadata: Record<string, unknown> },
  authError: null as null | { name: string; status?: number; message: string },
  role: "member",
  approval: "approved",
  team: "o1" as string | null,
  inserted: [] as Record<string, unknown>[],
  updated: [] as unknown[],
  revoked: [] as unknown[],
  amr: "password",
}));
const tokenUser = vi.hoisted(() => async () => ({ data: { user: { id: "u1" } } }));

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
      getUser: tokenUser,
      admin: {
        updateUserById: async (...args: unknown[]) => (s.updated.push(args), { error: null }),
        signOut: async (...args: unknown[]) => (s.revoked.push(args), { error: null }),
      },
    },
    from: () => ({ insert: async (row: Record<string, unknown>) => (s.inserted.push(row), { error: null }) }),
  }),
}));

import { DELETE, GET, POST } from "@/app/api/v1/extension/grant/route";
import { POST as REVOKE } from "@/app/api/v1/extension/revoke/route";

const challenge = "c".repeat(43);
const get = (headers: Record<string, string> = {}) =>
  GET(new Request("https://trackme.test/api/v1/extension/grant", { headers }));
const post = (body: object, headers: Record<string, string> = {}) =>
  POST(
    new Request("https://trackme.test/api/v1/extension/grant", {
      method: "POST",
      headers: { origin: "https://trackme.test", host: "trackme.test", ...headers },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  Object.assign(s, {
    user: { id: "u1", app_metadata: { tracking_consent_at: "2026-01-01" } },
    authError: null,
    amr: "password",
    role: "member",
    approval: "approved",
    team: "o1",
  });
  s.inserted.length = s.updated.length = s.revoked.length = 0;
});

describe("grant route", () => {
  it("issues a short lived code and stores only its hash, for the signed-in person", async () => {
    const res = await post({ codeChallenge: challenge });
    const { code } = await res.json();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(s.inserted[0].user_id).toBe("u1");
    expect(JSON.stringify(s.inserted[0])).not.toContain(code);
    expect(Date.parse(s.inserted[0].expires_at as string) - Date.now()).toBeLessThanOrEqual(60_000);
  });

  it("refuses other sites, signed-out people, other roles, unapproved and removed members", async () => {
    expect((await post({ codeChallenge: challenge }, { origin: "https://evil.test" })).status).toBe(403);
    expect((await post({ codeChallenge: challenge }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    for (const role of ["manager", "super_admin"]) {
      s.role = role;
      expect((await post({ codeChallenge: challenge })).status).toBe(403);
    }
    s.role = "member";
    for (const approval of ["pending", "rejected"]) {
      s.approval = approval;
      expect((await post({ codeChallenge: challenge })).status).toBe(403);
    }
    s.approval = "approved";
    s.team = null;
    expect((await post({ codeChallenge: challenge })).status).toBe(403);
    s.user = null;
    expect((await post({ codeChallenge: challenge })).status).toBe(401);
    expect(s.inserted).toHaveLength(0);
  });

  it("never accepts a bearer token in place of the cookie", async () => {
    const authorization = { authorization: "Bearer stolen" };
    expect((await get(authorization)).status).toBe(401);
    expect((await post({ codeChallenge: challenge }, authorization)).status).toBe(403);
    const del = await DELETE(
      new Request("https://trackme.test", {
        method: "DELETE",
        headers: { origin: "https://trackme.test", host: "trackme.test", ...authorization },
      }),
    );
    expect(del.status).toBe(403);
    expect(s.inserted).toHaveLength(0);
    expect(s.updated).toHaveLength(0);
  });

  it("refuses a session that did not begin with a password, such as the extension's own", async () => {
    s.amr = "otp";
    expect(await (await get()).json()).toMatchObject({ eligible: false });
    expect((await post({ codeChallenge: challenge })).status).toBe(403);
    const del = await DELETE(
      new Request("https://trackme.test", { method: "DELETE", headers: { origin: "https://trackme.test", host: "trackme.test" } }),
    );
    expect(del.status).toBe(401);
    expect(s.inserted).toHaveLength(0);
    expect(s.updated).toHaveLength(0);
  });

  it("needs agreement once, and records it where only the server can write", async () => {
    s.user = { id: "u1", app_metadata: {} };
    expect((await post({ codeChallenge: challenge })).status).toBe(400);
    // An agreement given for another account is not this one's.
    expect((await post({ codeChallenge: challenge, agreed: true, userId: "u2" })).status).toBe(400);
    expect(s.updated).toHaveLength(0);
    expect((await post({ codeChallenge: challenge, agreed: true, userId: "u1" })).status).toBe(200);
    expect(s.updated[0]).toEqual(["u1", { app_metadata: { tracking_consent_at: expect.any(String) } }]);
  });

  it("tells signed out apart from an outage", async () => {
    s.user = null;
    expect(await (await get()).json()).toEqual({ userId: null, eligible: false, consented: false });
    for (const error of [
      { name: "AuthRetryableFetchError", message: "fetch failed" },
      { name: "AuthApiError", status: 429, message: "rate limited" },
    ]) {
      s.authError = error;
      expect((await get()).status).toBe(503);
    }
  });

  it("revokes only the session of the token sent", async () => {
    await REVOKE(new Request("https://trackme.test", { method: "POST", headers: { authorization: "Bearer t1" } }));
    await REVOKE(new Request("https://trackme.test", { method: "POST" }));
    expect(s.revoked).toEqual([["t1", "local"]]);
  });

  it("takes back the agreement on Disconnect, from the extension or the page", async () => {
    const withdrawn = ["u1", { app_metadata: { tracking_consent_at: null } }];
    await REVOKE(
      new Request("https://trackme.test", {
        method: "POST",
        headers: { authorization: "Bearer t1" },
        body: JSON.stringify({ withdraw: true }),
      }),
    );
    expect(s.updated).toEqual([withdrawn]);
    const del = (origin: string) =>
      DELETE(new Request("https://trackme.test", { method: "DELETE", headers: { origin, host: "trackme.test" } }));
    expect((await del("https://evil.test")).status).toBe(403);
    expect((await del("https://trackme.test")).status).toBe(204);
    expect(s.updated).toEqual([withdrawn, withdrawn]);
  });
});
