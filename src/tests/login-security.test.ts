import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  userRpc: vi.fn(),
  adminRpc: vi.fn(),
  hasAdmin: { value: true },
  limit: { value: true },
  email: { value: "real@x.io" as string | null },
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${url};307;` });
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.7" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { signInWithPassword: mocks.signIn },
    rpc: mocks.userRpc,
    from: () => {
      throw new Error("login must not read profiles with the user client");
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => (mocks.hasAdmin.value ? { rpc: mocks.adminRpc } : null),
}));
vi.mock("@/lib/auth-rbac", () => ({
  resolveUserSystemRole: async () => ({ role: "member", approvalStatus: "approved", isPendingSignup: false }),
  getRoleHome: () => "/member",
}));

import { login } from "@/app/auth/actions";

// Made up for each run and only ever sent to the mocked sign-in: no account uses them.
const TEST_PASSWORD = crypto.randomUUID();
const WRONG_PASSWORD = crypto.randomUUID();

function form(fields: Record<string, string>) {
  const f = new FormData();
  Object.entries(fields).forEach(([k, v]) => f.set(k, v));
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasAdmin.value = true;
  mocks.limit.value = true;
  mocks.email.value = "real@x.io";
  mocks.signIn.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  mocks.adminRpc.mockImplementation(async (fn: string) => {
    if (fn === "rate_limit_hit") return { data: { allowed: mocks.limit.value, retry_after_seconds: 5 }, error: null };
    if (fn === "get_email_by_username") return { data: mocks.email.value, error: null };
    return { data: null, error: null };
  });
});

describe("login", () => {
  it("resolves a username on the server only; the user client never calls the lookup", async () => {
    await expect(login(form({ username: "Azan", password: TEST_PASSWORD }))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.adminRpc).toHaveBeenCalledWith("get_email_by_username", { p_username: "Azan" });
    expect(mocks.userRpc).not.toHaveBeenCalled();
    expect(mocks.signIn).toHaveBeenCalledWith({ email: "real@x.io", password: TEST_PASSWORD });
  });

  it("answers an unknown username and a wrong password with the same message and never returns the email", async () => {
    mocks.email.value = null;
    const unknown = await login(form({ username: "ghost", password: TEST_PASSWORD }));
    mocks.email.value = "real@x.io";
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { message: "Invalid login credentials", status: 400, code: "invalid_credentials" } });
    const wrong = await login(form({ username: "azan", password: WRONG_PASSWORD }));
    expect(unknown).toEqual({ error: "Invalid username or password" });
    expect(wrong).toEqual(unknown);
    expect(JSON.stringify([unknown, wrong])).not.toContain("real@x.io");
    expect(mocks.signIn).toHaveBeenCalledTimes(1); // unknown username never reaches Auth
  });

  it("still logs in by email without a username lookup", async () => {
    await expect(login(form({ username: "me@x.io", password: TEST_PASSWORD }))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.adminRpc).not.toHaveBeenCalledWith("get_email_by_username", expect.anything());
  });

  it("blocks after the limit with no lookup and no sign-in attempt", async () => {
    mocks.limit.value = false;
    const res = await login(form({ username: "azan", password: TEST_PASSWORD }));
    expect(res).toMatchObject({ error: expect.stringMatching(/Too many attempts/) });
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalledWith("get_email_by_username", expect.anything());
  });

  it("counts per address and per identifier, with hashed keys", async () => {
    await login(form({ username: "me@x.io", password: WRONG_PASSWORD })).catch(() => {});
    const keys = mocks.adminRpc.mock.calls.filter((c) => c[0] === "rate_limit_hit").map((c) => c[1].p_key as string);
    expect(keys.some((k) => k.startsWith("login:ip:"))).toBe(true);
    expect(keys.some((k) => k.startsWith("login:id:"))).toBe(true);
    expect(keys.join()).not.toMatch(/me@x\.io|198\.51/);
  });

  it("fails closed when the counter breaks: no lookup, no sign-in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.adminRpc.mockImplementation(async () => ({ data: null, error: { code: "XX000" } }));
    const res = await login(form({ username: "me@x.io", password: TEST_PASSWORD }));
    expect(res).toMatchObject({ error: expect.stringMatching(/temporarily unavailable/) });
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("without the service role, username login is refused clearly; email login still works", async () => {
    mocks.hasAdmin.value = false;
    expect(await login(form({ username: "azan", password: TEST_PASSWORD }))).toMatchObject({ error: expect.stringMatching(/email/i) });
    await expect(login(form({ username: "me@x.io", password: TEST_PASSWORD }))).rejects.toThrow("NEXT_REDIRECT");
  });

  it("never blames the person's details for an outage", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const outage = { error: expect.stringMatching(/can't reach the service/), safe: true };
    // What auth-js returns when the request never got an answer.
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { name: "AuthRetryableFetchError", message: "fetch failed", status: 0 } });
    expect(await login(form({ username: "me@x.io", password: TEST_PASSWORD }))).toEqual(outage);
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { message: "upstream", status: 502 } });
    expect(await login(form({ username: "me@x.io", password: TEST_PASSWORD }))).toEqual(outage);
    mocks.signIn.mockRejectedValue(new TypeError("fetch failed"));
    expect(await login(form({ username: "me@x.io", password: TEST_PASSWORD }))).toEqual(outage);

    mocks.signIn.mockClear();
    mocks.adminRpc.mockImplementation(async (fn: string) =>
      fn === "rate_limit_hit" ? { data: { allowed: true }, error: null } : { data: null, error: { message: "TypeError: fetch failed", code: "" } });
    expect(await login(form({ username: "azan", password: TEST_PASSWORD }))).toEqual(outage);
    expect(mocks.signIn).not.toHaveBeenCalled();
  });
});
