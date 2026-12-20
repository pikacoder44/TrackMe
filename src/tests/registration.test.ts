import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isExistingUserSignup,
  normalizeUsername,
  parseRegistrationRole,
  validateRegistrationInput,
} from "@/lib/registration";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  rpc: vi.fn(),
  tableOps: [] as string[],
  adminCreateUser: vi.fn(),
  usernameTaken: { value: false },
  orgLookup: { value: { id: "org-1", name: "Acme", require_approval: true } as unknown },
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), {
      digest: `NEXT_REDIRECT;replace;${url};307;`,
    });
  },
}));

function table(name: string) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.ilike = () => chain;
  chain.limit = () => chain;
  chain.update = () => {
    mocks.tableOps.push(`${name}.update`);
    return chain;
  };
  chain.upsert = async () => {
    mocks.tableOps.push(`${name}.upsert`);
    return { error: null };
  };
  chain.maybeSingle = async () => ({
    data:
      name === "profiles"
        ? mocks.usernameTaken.value
          ? { id: "someone" }
          : null
        : mocks.orgLookup.value,
    error: null,
  });
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { signUp: mocks.signUp, signInWithPassword: mocks.signInWithPassword },
    rpc: mocks.rpc,
    from: table,
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { createUser: mocks.adminCreateUser } },
    from: table,
  }),
}));

import { register } from "@/app/auth/actions";

function form(fields: Record<string, string>) {
  const f = new FormData();
  Object.entries({
    firstName: "Azan",
    lastName: "Ahmed",
    email: "azan@employee.com",
    username: "azan",
    password: "secret123",
    teamCode: "",
    ...fields,
  }).forEach(([k, v]) => f.set(k, v));
  return f;
}

async function redirectedTo(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (e) {
    return (e as { digest?: string }).digest ?? null;
  }
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tableOps.length = 0;
  mocks.usernameTaken.value = false;
  mocks.signUp.mockResolvedValue({
    data: { user: { id: "new-user", identities: [{ id: "i" }] } },
    error: null,
  });
  mocks.adminCreateUser.mockResolvedValue({
    data: { user: { id: "new-manager" } },
    error: null,
  });
  mocks.signInWithPassword.mockResolvedValue({ error: null });
  mocks.rpc.mockResolvedValue({ data: { success: true }, error: null });
});

describe("registration helpers", () => {
  it("requires an explicit valid role and has no default", () => {
    expect(parseRegistrationRole("member")).toBe("member");
    expect(parseRegistrationRole("manager")).toBe("manager");
    for (const bad of [null, undefined, "", "admin", "super_admin", "MANAGER", 1]) {
      expect(parseRegistrationRole(bad)).toBeNull();
    }
  });

  it("keeps team codes exclusive to employees", () => {
    expect(validateRegistrationInput({ role: "manager", teamCode: "TRACK-1" })).toMatch(
      /do not use a team code/,
    );
    expect(validateRegistrationInput({ role: "member", teamCode: "" })).toMatch(
      /Team Code/,
    );
    expect(validateRegistrationInput({ role: "member", teamCode: "TRACK-1" })).toBeNull();
    expect(validateRegistrationInput({ role: "manager", teamCode: "" })).toBeNull();
  });

  it("normalizes usernames and detects hidden duplicate emails", () => {
    expect(normalizeUsername(" Azan ", "x@y.com")).toBe("azan");
    expect(normalizeUsername("", "Azan.Ahmed+1@y.com")).toBe("azan.ahmed1");
    expect(isExistingUserSignup({ identities: [] })).toBe(true);
    expect(isExistingUserSignup({ identities: [{}] })).toBe(false);
    expect(isExistingUserSignup(null)).toBe(false);
  });
});

describe("register action", () => {
  it("member: signs up as member and joins the team through the code", async () => {
    const dest = await redirectedTo(
      register(form({ role: "member", teamCode: "track-1" })),
    );
    expect(dest).toContain("/install?registered=true");
    const meta = mocks.signUp.mock.calls[0][0].options.data;
    expect(meta.role).toBe("member");
    expect(mocks.rpc).toHaveBeenCalledWith("join_org_by_team_code", {
      p_user_id: "new-user",
      p_team_code: "TRACK-1",
    });
    expect(mocks.adminCreateUser).not.toHaveBeenCalled();
  });

  it("manager: registers as manager, never joins an organization", async () => {
    const dest = await redirectedTo(register(form({ role: "manager" })));
    expect(dest).toContain("/pending");
    expect(mocks.adminCreateUser.mock.calls[0][0].user_metadata.role).toBe(
      "manager",
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.tableOps).not.toContain("organization_members.upsert");
  });

  it("rejects a missing role instead of defaulting to one", async () => {
    const res = await register(form({}));
    expect(res).toEqual({ error: "Choose Employee or Manager to continue." });
    expect(mocks.signUp).not.toHaveBeenCalled();
    expect(mocks.adminCreateUser).not.toHaveBeenCalled();
  });

  it("rejects a manager submitting a team code and an employee without one", async () => {
    expect(
      (await register(form({ role: "manager", teamCode: "TRACK-1" }))) as { error: string },
    ).toHaveProperty("error");
    expect(
      (await register(form({ role: "member", teamCode: "" }))) as { error: string },
    ).toHaveProperty("error");
    expect(mocks.signUp).not.toHaveBeenCalled();
    expect(mocks.adminCreateUser).not.toHaveBeenCalled();
  });

  it("refuses a taken username before creating any account", async () => {
    mocks.usernameTaken.value = true;
    const res = await register(form({ role: "member", teamCode: "TRACK-1" }));
    expect(res).toEqual({ error: "That username is taken. Choose another one." });
    expect(mocks.signUp).not.toHaveBeenCalled();
    const res2 = await register(form({ role: "manager" }));
    expect(res2).toHaveProperty("error");
    expect(mocks.adminCreateUser).not.toHaveBeenCalled();
  });

  it("does not join a team for an email that already has an account", async () => {
    mocks.signUp.mockResolvedValue({
      data: { user: { id: "fake", identities: [] } },
      error: null,
    });
    const res = await register(form({ role: "member", teamCode: "TRACK-1" }));
    expect(res).toEqual({ error: "An account with this email already exists." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
