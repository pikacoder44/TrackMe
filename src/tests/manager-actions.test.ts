import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const h = vi.hoisted(() => ({
  user: { id: "mgr" } as { id: string } | null,
  tables: {} as Record<string, unknown>,
  rpc: vi.fn(),
  eq: [] as unknown[][],
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user } }) },
    rpc: h.rpc,
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order"]) q[m] = () => q;
      q.eq = (...a: unknown[]) => { h.eq.push([table, ...a]); return q; };
      q.maybeSingle = async () => ({ data: h.tables[table] ?? null });
      q.single = q.maybeSingle;
      q.then = (res: (v: unknown) => void) => res({ data: h.tables[table] ? [h.tables[table]] : [], error: null });
      return q;
    },
  }),
}));

import {
  adjustEntryAction, approveExtraShiftAction, cancelExtensionAction, closeShiftAction, extendShiftAction, removeMemberAction, voidEntryAction,
} from "@/app/manager/members/actions";
import { saveShiftScheduleAction } from "@/app/manager/settings/actions";
import { decideScheduleRequestAction } from "@/components/dashboard/schedule-request-actions";
import { GET } from "@/app/api/v1/manager/reports/[id]/route";

const later = "2026-05-04T17:00:00Z";
const ACTIONS: [string, string, () => Promise<{ error?: string; success?: boolean }>][] = [
  ["correct an entry", "attendance_adjust_entry", () => adjustEntryAction(ORG, ID, 60, "Left early")],
  ["take an entry out", "attendance_review_entry", () => voidEntryAction(ORG, ID, "Left early")],
  ["end a shift", "attendance_manager_close", () => closeShiftAction(ORG, ID, later, "Left early")],
  ["add extra time", "shift_extension_grant", () => extendShiftAction(ORG, ID, later, "Left early")],
  ["approve an extra shift", "shift_extra_approve", () => approveExtraShiftAction(ORG, ID, "2026-05-04T09:00:00Z", later, "Stock count")],
  ["cancel extra time", "shift_extension_cancel", () => cancelExtensionAction(ORG, ID)],
  ["remove a member", "manager_remove_member", () => removeMemberAction(ORG, ID, "Left early")],
  ["save the schedule", "shift_schedule_save", () => saveShiftScheduleAction(ORG, { enabled: true, timezone: "UTC", days: [] })],
];

beforeEach(() => {
  h.user = { id: "mgr" };
  h.eq = [];
  h.tables = {
    organization_members: { role: "manager", approval_status: "approved", organization_id: ORG },
    time_entries: { approval_status: "pending" },
  };
  h.rpc.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
});

describe.each(ACTIONS)("%s", (_name, fn, run) => {
  it("is one call to its audited database function, which never gets the caller's identity", async () => {
    expect(await run()).toEqual({ success: true });
    expect(h.rpc.mock.calls.map((c) => c[0])).toEqual([fn]);
    expect(JSON.stringify(h.rpc.mock.calls)).not.toContain("mgr");
  });
  it.each([
    ["signed out", () => { h.user = null; }],
    ["a member", () => { h.tables.organization_members = { role: "member", approval_status: "approved" }; }],
    ["a manager still waiting", () => { h.tables.organization_members = { role: "manager", approval_status: "pending" }; }],
    ["a super admin", () => { h.tables.organization_members = { role: "super_admin", approval_status: "approved" }; }],
    ["someone outside the team", () => { h.tables.organization_members = null; }],
  ])("is refused before any change for %s", async (_who, arrange) => {
    arrange();
    expect((await run()).error).toBeTruthy();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("shows a short sentence when the database refuses, never its code", async () => {
    h.rpc.mockResolvedValue({ data: { ok: false, code: "forbidden" }, error: null });
    const { error } = await run();
    expect(error).toMatch(/^[A-Z].*\.$/);
    expect(error).not.toContain("forbidden");
    h.rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "relation secret" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await run()).error).not.toContain("secret");
  });
});

describe("taking an entry out of the hours", () => {
  it("needs a reason", async () => {
    expect((await voidEntryAction(ORG, ID, "  no ")).error).toBe("Add a short reason.");
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("corrects an approved entry to zero, because decisions are final", async () => {
    h.tables.time_entries = { approval_status: "approved" };
    await voidEntryAction(ORG, ID, "Duplicate entry");
    expect(h.rpc).toHaveBeenCalledWith("attendance_adjust_entry", { p_entry: ID, p_new_duration_seconds: 0, p_reason: "Duplicate entry" });
  });
  it("only looks for the entry inside the manager's team", async () => {
    h.tables.time_entries = null;
    expect((await voidEntryAction(ORG, ID, "Duplicate entry")).error).toBeTruthy();
    expect(h.eq).toContainEqual(["time_entries", "organization_id", ORG]);
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe("bad input never reaches the database", () => {
  it.each([
    () => closeShiftAction(ORG, "not-an-id", later, "Left early"),
    () => closeShiftAction(ORG, ID, "yesterday-ish", "Left early"),
    () => extendShiftAction(ORG, ID, "soon", "Left early"),
    () => approveExtraShiftAction(ORG, ID, "soon", later, "Stock count"),
    () => adjustEntryAction(ORG, ID, Number.NaN, "Left early"),
    () => removeMemberAction(ORG, "x", "Left early"),
  ])("case %#", async (run) => {
    expect((await run()).error).toBeTruthy();
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/manager/reports/[id]", () => {
  const get = (id = ID) => GET(new Request("http://x"), { params: Promise.resolve({ id }) });
  const report = (file_url: string, organization_id = ORG) => {
    h.tables.daily_reports = { organization_id, file_name: 'Report "May"\r\nX: 1.html', file_url };
  };
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co"));

  it("sends the file as a download, never as a page", async () => {
    report(`data:text/html;base64,${Buffer.from("<script>1</script>").toString("base64")}`);
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<script>1</script>");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename\*=UTF-8''Report%20%22May%22%0D%0A/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
  it("only redirects to our own storage", async () => {
    report("https://proj.supabase.co/storage/v1/object/public/daily-reports/a.pdf");
    expect((await get()).headers.get("location")).toContain("https://proj.supabase.co/");
    for (const url of ["https://evil.example/a.pdf", "javascript:alert(1)", "//evil.example", "", "https://proj.supabase.co.evil.example/a"]) {
      report(url);
      expect((await get()).status, url).toBe(404);
    }
  });
  it("answers 404 for another team, a missing report and a bad id, and 401 when signed out", async () => {
    report("data:text/plain;base64,QQ==", "33333333-3333-4333-8333-333333333333");
    expect((await get()).status).toBe(404);
    h.tables.daily_reports = null;
    expect((await get()).status).toBe(404);
    expect((await get("../../etc")).status).toBe(404);
    h.user = null;
    expect((await get()).status).toBe(401);
  });
  it("serves a super admin, who manages no team", async () => {
    report("data:text/plain;base64,QQ==");
    h.tables.organization_members = null;
    h.tables.profiles = { role: "super_admin", approval_status: "approved" };
    expect((await get()).status).toBe(200);
  });
  it("a member of the team cannot use it", async () => {
    report("data:text/plain;base64,QQ==");
    h.tables.organization_members = null; // the query asks for approved manager rows only
    expect((await get()).status).toBe(404);
    expect(h.eq).toContainEqual(["organization_members", "role", "manager"]);
  });
});

describe("schedule change approval", () => {
  it("tells the manager when a save is waiting for approval", async () => {
    h.rpc.mockResolvedValue({ data: { ok: true, pending: true }, error: null });
    expect(await saveShiftScheduleAction(ORG, { enabled: false, timezone: "UTC", days: [] })).toEqual({ success: true, pending: true });
  });
  it("sends only the request and the decision, and passes the refusal on in plain words", async () => {
    h.rpc.mockResolvedValue({ data: { ok: false, code: "own_request" }, error: null });
    expect(await decideScheduleRequestAction(ID, "approved")).toEqual({ error: "Someone else has to approve your request." });
    expect(h.rpc.mock.calls).toEqual([["shift_schedule_decide", { p_request: ID, p_decision: "approved" }]]);
  });
  it("does nothing when signed out", async () => {
    h.user = null;
    expect(await decideScheduleRequestAction(ID, "approved")).toHaveProperty("error");
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
