import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  getRoleHome,
  resolveMemberAccess,
  resolveUserSystemRole,
} from "@/lib/auth-rbac";
import {
  decideTracking,
  getRequestUser,
  getTrackingAccess,
} from "@/lib/tracking-access";
import {
  generatePairingCode,
  hashPairingCode,
  normalizePairingCode,
} from "@/lib/extension-pairing";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const user = { id: "u1", email: "m@example.com" } as User;

interface Profile {
  role: string;
  approval_status: string;
  is_pending_signup: boolean;
}
interface Membership {
  organization_id: string;
  role: string;
  approval_status: string;
}

// Minimal fake of the two tables resolveUserSystemRole reads.
function fakeSupabase(
  profile: Profile | null,
  memberships: Membership[],
  getUserResult: { user: User | null } = { user },
): SupabaseClient {
  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: getUserResult,
        error: getUserResult.user ? null : { message: "no session" },
      })),
    },
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === "profiles"
            ? { maybeSingle: async () => ({ data: profile }) }
            : Promise.resolve({ data: memberships }),
      }),
    }),
  } as unknown as SupabaseClient;
}

const stalePendingProfile: Profile = {
  role: "member",
  approval_status: "pending",
  is_pending_signup: true,
};

describe("member approval lifecycle", () => {
  it("pending member stays pending and cannot track", async () => {
    const sb = fakeSupabase(stalePendingProfile, [
      { organization_id: ORG_A, role: "member", approval_status: "pending" },
    ]);
    const r = await resolveUserSystemRole(sb, user);
    expect(r.approvalStatus).toBe("pending");
    expect(r.isPendingSignup).toBe(true);
    expect(getRoleHome(r.role, r.approvalStatus, r.isPendingSignup)).toBe(
      "/pending",
    );
    expect(decideTracking(r)).toMatchObject({
      status: "pending",
      canTrack: false,
    });
  });

  it("approved membership wins over a stale pending profile (the reported bug)", async () => {
    // Manager approved the membership, but the profile update matched 0 rows.
    const sb = fakeSupabase(stalePendingProfile, [
      { organization_id: ORG_A, role: "member", approval_status: "approved" },
    ]);
    const r = await resolveUserSystemRole(sb, user);
    expect(r.approvalStatus).toBe("approved");
    expect(r.isPendingSignup).toBe(false);
    expect(r.organizationId).toBe(ORG_A);
    expect(getRoleHome(r.role, r.approvalStatus, r.isPendingSignup)).toBe(
      "/member",
    );
    expect(decideTracking(r)).toMatchObject({
      status: "approved",
      canTrack: true,
      organizationId: ORG_A,
    });
  });

  it("rejected member is sent to /pending and cannot track", async () => {
    const sb = fakeSupabase(
      { ...stalePendingProfile, approval_status: "rejected" },
      [{ organization_id: ORG_A, role: "member", approval_status: "rejected" }],
    );
    const r = await resolveUserSystemRole(sb, user);
    expect(r.approvalStatus).toBe("rejected");
    expect(getRoleHome(r.role, r.approvalStatus, r.isPendingSignup)).toBe(
      "/pending",
    );
    expect(decideTracking(r)).toMatchObject({
      status: "rejected",
      canTrack: false,
    });
  });

  it("an approved profile without an approved membership is not approved", async () => {
    const sb = fakeSupabase(
      { role: "member", approval_status: "approved", is_pending_signup: false },
      [],
    );
    const r = await resolveUserSystemRole(sb, user);
    expect(r.approvalStatus).toBe("pending");
    expect(r.organizationId).toBeNull();
    expect(decideTracking(r).canTrack).toBe(false);
  });

  it("missing membership and missing profile never grants access", async () => {
    const r = await resolveUserSystemRole(fakeSupabase(null, []), user);
    expect(r.approvalStatus).toBe("pending");
    expect(decideTracking(r).canTrack).toBe(false);
  });

  it("approval changes are reflected on the next resolution", async () => {
    const pending: Membership[] = [
      { organization_id: ORG_A, role: "member", approval_status: "pending" },
    ];
    const before = await resolveUserSystemRole(
      fakeSupabase(stalePendingProfile, pending),
      user,
    );
    const after = await resolveUserSystemRole(
      fakeSupabase(stalePendingProfile, [
        { ...pending[0], approval_status: "approved" },
      ]),
      user,
    );
    expect(decideTracking(before).canTrack).toBe(false);
    expect(decideTracking(after).canTrack).toBe(true);
  });

  describe("multiple organization memberships", () => {
    it("prefers approved, then pending, then rejected", () => {
      expect(
        resolveMemberAccess([
          { organization_id: ORG_A, role: "member", approval_status: "rejected" },
          { organization_id: ORG_B, role: "member", approval_status: "approved" },
        ]),
      ).toEqual({ organizationId: ORG_B, approvalStatus: "approved" });
      expect(
        resolveMemberAccess([
          { organization_id: ORG_A, role: "member", approval_status: "rejected" },
          { organization_id: ORG_B, role: "member", approval_status: "pending" },
        ]),
      ).toEqual({ organizationId: ORG_B, approvalStatus: "pending" });
    });

    it("tracks only in the approved organization", async () => {
      const sb = fakeSupabase(stalePendingProfile, [
        { organization_id: ORG_A, role: "member", approval_status: "pending" },
        { organization_id: ORG_B, role: "member", approval_status: "approved" },
      ]);
      const decision = decideTracking(await resolveUserSystemRole(sb, user));
      expect(decision.organizationId).toBe(ORG_B);
    });

    it("ignores memberships that are not member memberships", () => {
      expect(
        resolveMemberAccess([
          { organization_id: ORG_A, role: "manager", approval_status: "approved" },
        ]).approvalStatus,
      ).toBe("pending");
    });
  });

  it("super admins cannot track", () => {
    expect(
      decideTracking({
        role: "super_admin",
        organizationId: null,
        approvalStatus: "approved",
        isPendingSignup: false,
      }).canTrack,
    ).toBe(false);
  });
});

describe("tracking API access (unauthorized sync, cross-organization)", () => {
  const req = (headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/v1/events/sync", { headers });

  it("rejects unauthenticated requests with 401", async () => {
    const sb = fakeSupabase(null, [], { user: null });
    const access = await getTrackingAccess(sb, req());
    expect(access).toMatchObject({ ok: false, httpStatus: 401 });
    if (!access.ok) expect(access.decision.status).toBe("unauthenticated");
  });

  it("rejects pending and rejected members with 403", async () => {
    for (const status of ["pending", "rejected"]) {
      const sb = fakeSupabase(stalePendingProfile, [
        { organization_id: ORG_A, role: "member", approval_status: status },
      ]);
      const access = await getTrackingAccess(sb, req());
      expect(access).toMatchObject({ ok: false, httpStatus: 403 });
    }
  });

  it("scopes an approved member to their own verified organization", async () => {
    const sb = fakeSupabase(stalePendingProfile, [
      { organization_id: ORG_A, role: "member", approval_status: "approved" },
      { organization_id: ORG_B, role: "member", approval_status: "pending" },
    ]);
    const access = await getTrackingAccess(sb, req());
    expect(access.ok).toBe(true);
    // The organization comes from the server; nothing in the request is read.
    if (access.ok) expect(access.organizationId).toBe(ORG_A);
  });

  it("verifies a Bearer token with Supabase instead of trusting it", async () => {
    const sb = fakeSupabase(null, []);
    await getRequestUser(sb, req({ authorization: "Bearer abc.def.ghi" }));
    expect(sb.auth.getUser).toHaveBeenCalledWith("abc.def.ghi");
  });

  it("falls back to the cookie session without a Bearer token", async () => {
    const sb = fakeSupabase(null, []);
    await getRequestUser(sb, req());
    expect(sb.auth.getUser).toHaveBeenCalledWith();
  });
});

describe("extension pairing codes", () => {
  it("generates readable 8-character codes", () => {
    for (let i = 0; i < 50; i++) {
      const code = generatePairingCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
      expect(normalizePairingCode(code)).toBe(code);
    }
  });

  it("accepts display formatting and rejects junk", () => {
    expect(normalizePairingCode("abcd-2345")).toBe("ABCD2345");
    expect(normalizePairingCode(" abcd 2345 ")).toBe("ABCD2345");
    expect(normalizePairingCode("short")).toBeNull();
    expect(normalizePairingCode("ABCD0O1I")).toBeNull();
    expect(normalizePairingCode(12345678)).toBeNull();
    expect(normalizePairingCode(undefined)).toBeNull();
  });

  it("stores only a hash, never the code", () => {
    const hash = hashPairingCode("ABCD2345");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("ABCD2345");
    expect(hashPairingCode("ABCD2345")).toBe(hash);
    expect(hashPairingCode("ABCD2346")).not.toBe(hash);
  });
});
