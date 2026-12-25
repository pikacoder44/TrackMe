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
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user }, error: s.authError }) },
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
      admin: {
        updateUserById: async (...args: unknown[]) => (s.updated.push(args), { error: null }),
        signOut: async (...args: unknown[]) => (s.revoked.push(args), { error: null }),
      },
    },
    from: () => ({ insert: async (row: Record<string, unknown>) => (s.inserted.push(row), { error: null }) }),
  }),
}));

import { GET, POST } from "@/app/api/v1/extension/grant/route";
import { POST as REVOKE } from "@/app/api/v1/extension/revoke/route";

const challenge = "c".repeat(43);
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

  it("needs agreement once, and records it where only the server can write", async () => {
    s.user = { id: "u1", app_metadata: {} };
    expect((await post({ codeChallenge: challenge })).status).toBe(400);
    expect((await post({ codeChallenge: challenge, agreed: true })).status).toBe(200);
    expect(s.updated[0]).toEqual(["u1", { app_metadata: { tracking_consent_at: expect.any(String) } }]);
  });

  it("tells signed out apart from an outage", async () => {
    s.user = null;
    expect(await (await GET()).json()).toEqual({ userId: null, eligible: false, consented: false });
    s.authError = { name: "AuthRetryableFetchError", message: "fetch failed" };
    expect((await GET()).status).toBe(503);
  });

  it("revokes only the session of the token sent", async () => {
    await REVOKE(new Request("https://trackme.test", { method: "POST", headers: { authorization: "Bearer t1" } }));
    await REVOKE(new Request("https://trackme.test", { method: "POST" }));
    expect(s.revoked).toEqual([["t1", "local"]]);
  });
});
