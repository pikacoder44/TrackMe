import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  upsert: vi.fn(),
  adminRpc: vi.fn(),
  limit: { value: true },
  member: { value: { role: "manager", approval_status: "approved" } as unknown },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.adminRpc }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "mgr-1" } } }) },
    rpc: mocks.rpc,
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.single = async () => ({ data: mocks.member.value });
      c.upsert = mocks.upsert;
      c.insert = mocks.upsert;
      return c;
    },
  }),
}));

import { sendEmployeeInviteAction, regenerateTeamCode } from "@/app/manager/settings/actions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.limit.value = true;
  mocks.member.value = { role: "manager", approval_status: "approved" };
  mocks.rpc.mockResolvedValue({ data: { ok: true, invitation_id: "i1" }, error: null });
  mocks.adminRpc.mockImplementation(async () => ({ data: { allowed: mocks.limit.value, retry_after_seconds: 9 }, error: null }));
});

describe("manager invitations", () => {
  it("creates an invitation request and never writes membership rows", async () => {
    const res = await sendEmployeeInviteAction("org-1", " Person@X.io ");
    expect(res).toMatchObject({ success: true });
    expect(mocks.rpc).toHaveBeenCalledWith("invite_member_by_email", { p_org: "org-1", p_email: "person@x.io" });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect((res as { message: string }).message).not.toMatch(/join link|enrolled|added/i);
  });

  it("refuses a non-manager before calling the database", async () => {
    mocks.member.value = { role: "member", approval_status: "approved" };
    expect(await sendEmployeeInviteAction("org-1", "a@b.io")).toHaveProperty("error");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("maps database refusals to a plain message", async () => {
    mocks.rpc.mockResolvedValue({ data: { ok: false, code: "forbidden" }, error: null });
    expect(await sendEmployeeInviteAction("org-1", "a@b.io")).toEqual({ error: "You cannot invite people to this team." });
    mocks.rpc.mockResolvedValue({ data: { ok: false, code: "invalid_email" }, error: null });
    expect(await sendEmployeeInviteAction("org-1", "bad")).toEqual({ error: "Enter a valid email address." });
  });

  it("is rate limited per manager", async () => {
    mocks.limit.value = false;
    expect(await sendEmployeeInviteAction("org-1", "a@b.io")).toEqual({ error: expect.stringMatching(/Too many attempts/) });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("limits Team Code regeneration per manager", async () => {
    mocks.limit.value = false;
    expect(await regenerateTeamCode("org-1")).toEqual({ error: expect.stringMatching(/Too many attempts/) });
  });
});
