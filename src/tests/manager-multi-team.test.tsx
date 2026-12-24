import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; method: string; args: unknown[] };
const h = vi.hoisted(() => ({
  calls: [] as { table: string; method: string; args: unknown[] }[],
  data: {} as Record<string, unknown>,
  cookie: undefined as string | undefined,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "trackme_team" && h.cookie ? { value: h.cookie } : undefined) }),
}));

vi.mock("next/link", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect:${to}`); },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "mgr" } } }) },
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "not", "in", "order", "range", "limit", "ilike", "gte", "gt", "lt", "is"]) {
        q[m] = (...args: unknown[]) => { h.calls.push({ table, method: m, args }); return q; };
      }
      q.maybeSingle = async () => ({ data: first(h.data[table]) });
      q.single = q.maybeSingle;
      q.then = (res: (v: unknown) => void) => res({ data: h.data[table] ?? [], error: null });
      return q;
    },
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({
  resolveUserSystemRole: async () => ({ role: "manager", approvalStatus: "approved", isPendingSignup: false }),
}));

const first = (v: unknown) => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const used = (table: string, method: string, ...args: unknown[]) =>
  h.calls.some((c: Call) => c.table === table && c.method === method && JSON.stringify(c.args) === JSON.stringify(args));

import ApprovalsPage from "@/app/manager/members/page";
import SettingsPage from "@/app/manager/settings/page";
import EmployeePage from "@/app/manager/members/[id]/page";

beforeEach(() => { h.calls = []; h.data = {}; h.cookie = undefined; });

describe("a manager of several teams (who may also belong to one as a member)", () => {
  const twoTeams = () => {
    h.data = {
      organization_members: [{ organization_id: "o1" }, { organization_id: "o2" }],
      time_entries: [
        { id: "e1", organization_id: "o1", description: "a", duration_seconds: 60, started_at: "2026-01-01T00:00:00Z", project: null, member: { full_name: "A", email: "a@x" } },
      ],
    };
  };

  it("shows one team at a time: the first by default, each approved against its own team", async () => {
    twoTeams();
    const tree = JSON.stringify(await ApprovalsPage());
    expect(used("organization_members", "eq", "role", "manager")).toBe(true);
    expect(used("organization_members", "eq", "approval_status", "approved")).toBe(true);
    expect(used("time_entries", "in", "organization_id", ["o1"])).toBe(true);
    expect(tree).toContain('"organizationId":"o1"');
    expect(tree).not.toContain("Access Restricted");
  });

  it("follows the saved team choice, but only for a team the manager manages", async () => {
    twoTeams();
    h.cookie = "o2";
    await ApprovalsPage();
    expect(used("time_entries", "in", "organization_id", ["o2"])).toBe(true);
    h.calls = [];
    h.cookie = "someone-elses-team";
    await ApprovalsPage();
    expect(used("time_entries", "in", "organization_id", ["o1"])).toBe(true);
    expect(used("time_entries", "in", "organization_id", ["someone-elses-team"])).toBe(false);
  });

  it("a person with no approved manager assignment gets no access", async () => {
    h.data = { organization_members: [] };
    expect(JSON.stringify(await ApprovalsPage())).toContain("Access Restricted");
  });

  it("settings only look at manager assignments, so another membership cannot hide them", async () => {
    h.data = { organization_members: [{ role: "manager", approval_status: "approved", organization: { id: "o1", name: "Alpha", team_code: "TRACK-AAAA2222", require_approval: true } }] };
    await SettingsPage();
    expect(used("organization_members", "eq", "role", "manager")).toBe(true);
    expect(used("organization_members", "eq", "approval_status", "approved")).toBe(true);
  });

  it("a member is looked up in the selected team only", async () => {
    h.data = {
      organization_members: [{ organization_id: "o2", user_id: "emp", role: "member", organization: { id: "o2", name: "Beta" }, profile: { full_name: "E", email: "e@x" } }],
    };
    await EmployeePage({ params: Promise.resolve({ id: "emp" }) });
    expect(h.calls.some((c: Call) => c.table === "organization_members" && c.method === "eq" && c.args[0] === "organization_id")).toBe(true);
    expect(used("organization_members", "eq", "user_id", "emp")).toBe(true);
  });
});
