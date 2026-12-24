import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ role: "super_admin", row: null as Record<string, unknown> | null, calls: [] as unknown[][] }));

/** Records every call of a query chain; reads end in the row set by the test. */
const query = () => {
  const q: Record<string, unknown> = {};
  for (const name of ["from", "select", "eq", "ilike", "or", "update", "upsert"]) {
    q[name] = (...args: unknown[]) => { h.calls.push([name, ...args]); return q; };
  }
  q.maybeSingle = async () => ({ data: h.row, error: null });
  q.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
  return q;
};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "admin" } } }) }, from: query().from }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => query() }));
vi.mock("@/lib/auth-rbac", () => ({ resolveUserSystemRole: async () => ({ role: h.role }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { approveManagerAction, assignManagerToTeamAction, rejectManagerAction } from "@/app/admin/actions";

const manager = { id: "m1", role: "manager", approval_status: "approved" };
const called = (name: string) => h.calls.filter((c) => c[0] === name).map((c) => c.slice(1));
beforeEach(() => { h.role = "super_admin"; h.row = manager; h.calls = []; });

describe("finding the manager to assign", () => {
  it.each([
    ["Jane_Doe", "username", "jane\\_doe"],
    ["50%@x.io", "email", "50\\%@x.io"],
    ["x,role.eq.super_admin", "username", "x,role.eq.super\\_admin"],
  ])("treats %s as one exact value of %s", async (typed, column, value) => {
    expect(await assignManagerToTeamAction("team", typed)).toMatchObject({ success: true });
    expect(called("ilike")).toEqual([[column, value]]);
    expect(called("or")).toEqual([]);
  });
  it("never searches with a wildcard", async () => {
    expect(await assignManagerToTeamAction("team", "ja*")).toHaveProperty("error");
    expect(called("ilike")).toEqual([]);
    expect(called("upsert")).toEqual([]);
  });
});

describe.each([["approve", approveManagerAction], ["reject", rejectManagerAction]])("%s a manager", (_name, decide) => {
  it("changes only a request that is still waiting", async () => {
    expect(await decide("m1")).toEqual({ success: true });
    expect(called("eq")).toContainEqual(["approval_status", "pending"]);
    h.row = null; // nothing matched: already decided
    expect(await decide("m1")).toEqual({ error: "This request was already decided." });
  });
  it("is refused to anyone but a super admin", async () => {
    h.role = "manager";
    expect(await decide("m1")).toHaveProperty("error");
    expect(called("update")).toEqual([]);
  });
});
