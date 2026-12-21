import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  adminRpc: vi.fn(),
  user: { value: { id: "u1" } as unknown },
  limit: { value: "ok" as "ok" | "limited" | "error" },
  member: { value: { role: "manager", approval_status: "approved" } as unknown },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.adminRpc }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user.value } }) },
    rpc: mocks.rpc,
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.single = async () => ({ data: mocks.member.value });
      return c;
    },
  }),
}));

import { respondToInvitation } from "@/app/pending/actions";
import { revokeInvitationAction } from "@/app/manager/settings/actions";

const ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.user.value = { id: "u1" };
  mocks.limit.value = "ok";
  mocks.member.value = { role: "manager", approval_status: "approved" };
  mocks.adminRpc.mockImplementation(async () =>
    mocks.limit.value === "error"
      ? { data: null, error: { code: "XX000" } }
      : { data: { allowed: mocks.limit.value === "ok", retry_after_seconds: 5 }, error: null },
  );
});

describe("respondToInvitation", () => {
  it("forwards the answer for the signed-in user only", async () => {
    mocks.rpc.mockResolvedValue({ data: { ok: true, status: "accepted" }, error: null });
    expect(await respondToInvitation(ID, true)).toEqual({ ok: true, accepted: true });
    expect(mocks.rpc).toHaveBeenCalledWith("respond_to_invitation", { p_invitation_id: ID, p_accept: true });
  });

  it("rejects a malformed id and an anonymous caller before touching the database", async () => {
    expect(await respondToInvitation("x; drop", true)).toMatchObject({ ok: false });
    mocks.user.value = null;
    expect(await respondToInvitation(ID, true)).toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("shows a plain message for refusals", async () => {
    mocks.rpc.mockResolvedValue({ data: { ok: false, code: "already_in_team" }, error: null });
    expect(await respondToInvitation(ID, true)).toEqual({ ok: false, error: expect.stringMatching(/already on a team/) });
    mocks.rpc.mockResolvedValue({ data: { ok: false, code: "not_found" }, error: null });
    expect(await respondToInvitation(ID, true)).toEqual({ ok: false, error: expect.stringMatching(/no longer available/) });
  });

  it("is rate limited, and fails closed when the counter breaks", async () => {
    mocks.limit.value = "limited";
    expect(await respondToInvitation(ID, true)).toMatchObject({ ok: false, error: expect.stringMatching(/Too many/) });
    mocks.limit.value = "error";
    expect(await respondToInvitation(ID, true)).toMatchObject({ ok: false, error: expect.stringMatching(/temporarily unavailable/) });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("revokeInvitationAction", () => {
  it("cancels only an invitation the manager's team owns", async () => {
    mocks.rpc.mockImplementation(async (fn: string) =>
      fn === "list_org_invitations" ? { data: [{ id: ID }], error: null } : { data: { ok: true }, error: null },
    );
    expect(await revokeInvitationAction("org-1", ID)).toEqual({ success: true });
    expect(await revokeInvitationAction("org-1", "22222222-2222-2222-2222-222222222222")).toEqual({ error: "Invitation not found." });
  });

  it("refuses a non-manager and a malformed id", async () => {
    mocks.member.value = { role: "member", approval_status: "approved" };
    expect(await revokeInvitationAction("org-1", ID)).toHaveProperty("error");
    expect(await revokeInvitationAction("org-1", "bad")).toEqual({ error: "Invitation not found." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
