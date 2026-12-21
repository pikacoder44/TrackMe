import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  role: { role: "member", organizationId: "22222222-2222-4222-8222-222222222222", approvalStatus: "approved", isPendingSignup: false } as Record<string, unknown>,
  reply: { data: null, error: null } as { data: unknown; error: { code?: string; message?: string } | null },
  rpc: vi.fn(),
  revalidated: [] as string[],
  manager: { role: "manager", approval_status: "approved" } as Record<string, unknown> | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: h.user ? null : { message: "no" } }) },
    rpc: async (...args: unknown[]) => {
      h.rpc(...args);
      return h.reply;
    },
    from: () => {
      const q = { select: () => q, eq: () => q, single: async () => ({ data: h.manager }) };
      return q;
    },
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({ resolveUserSystemRole: async () => h.role }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => void h.revalidated.push(p) }));

import { POST as clockInRoute } from "@/app/api/v1/sessions/clock-in/route";
import { POST as clockOutRoute } from "@/app/api/v1/sessions/clock-out/route";
import { POST as breakRoute } from "@/app/api/v1/sessions/break/route";
import { GET as currentRoute } from "@/app/api/v1/sessions/current/route";
import { clockIn, clockOut, pauseSession, resumeSession } from "@/app/dashboard/actions";
import { approveTimeEntry, rejectTimeEntry } from "@/app/manager/members/actions";

const ORG = "22222222-2222-4222-8222-222222222222";
const SID = "33333333-3333-4333-8333-333333333333";
const KEY = "44444444-4444-4444-8444-444444444444";
const EID = "55555555-5555-4555-8555-555555555555";

const session = { sessionId: SID, organizationId: ORG, status: "active", startedAt: "2026-01-01T00:00:00Z", revision: 1, breakSeconds: 0, stale: false };
const state = (s = "clocked_in", sess: unknown = session) => ({ state: s, session: sess, asOf: "2026-01-01T00:00:00Z" });
const ok = (extra: Record<string, unknown> = {}) => ({ data: { ok: true, operation: "x", outcome: "applied", replayed: false, attendance: state(), ...extra }, error: null });
const fail = (code: string) => ({ data: { ok: false, code, attendance: state("clocked_out", null) }, error: null });
const post = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://t/api/v1/sessions/${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const lastArgs = () => h.rpc.mock.calls.at(-1)![1] as Record<string, unknown>;
const form = (v: Record<string, string>) => { const f = new FormData(); Object.entries(v).forEach(([k, x]) => f.set(k, x)); return f; };

beforeEach(() => {
  h.user = { id: "11111111-1111-4111-8111-111111111111" };
  h.role = { role: "member", organizationId: ORG, approvalStatus: "approved", isPendingSignup: false };
  h.reply = ok();
  h.rpc.mockReset();
  h.revalidated = [];
  h.manager = { role: "manager", approval_status: "approved" };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("extension API routes are adapters over the shared service", () => {
  it("clock-in: records the extension as the source, returns the legacy fields plus canonical state", async () => {
    const res = await clockInRoute(post("clock-in", { idempotency_key: KEY }, { authorization: "Bearer t" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ sessionId: SID, organizationId: ORG, outcome: "applied", attendance: { state: "clocked_in" } });
    expect(lastArgs()).toMatchObject({ p_operation: "clock_in", p_source: "extension", p_idempotency_key: KEY, p_organization_id: ORG });
  });

  it("clock-in: ignores an organization or user supplied in the body", async () => {
    await clockInRoute(post("clock-in", { organization_id: "99999999-9999-4999-8999-999999999999", user_id: "x" }, { authorization: "Bearer t" }));
    expect(lastArgs().p_organization_id).toBe(ORG);
  });

  it("clock-in: a repeat returns 200 with the same shift", async () => {
    h.reply = ok({ outcome: "noop" });
    expect((await clockInRoute(post("clock-in", {}, { authorization: "Bearer t" }))).status).toBe(200);
  });

  it("clock-in works with no body at all", async () => {
    expect((await clockInRoute(post("clock-in"))).status).toBe(201);
    expect(lastArgs().p_source).toBe("api");
  });

  it("refuses without a signed-in user and explains pending approval", async () => {
    h.user = null;
    expect((await clockInRoute(post("clock-in"))).status).toBe(401);
    expect(h.rpc).not.toHaveBeenCalled();
    h.user = { id: "11111111-1111-4111-8111-111111111111" };
    h.role = { ...h.role, approvalStatus: "pending", isPendingSignup: true };
    h.reply = { data: { ok: false, code: "forbidden" }, error: null };
    const res = await clockInRoute(post("clock-in"));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "Your account is waiting for manager approval.", approval_status: "pending" });
  });

  it("clock-out: needs a shift id so a late retry cannot close a newer shift", async () => {
    expect((await clockOutRoute(post("clock-out", {}))).status).toBe(400);
    expect(h.rpc).not.toHaveBeenCalled();
    h.reply = ok({ attendance: state("clocked_out", null), completed: { sessionId: SID, durationSeconds: 3600, breakSeconds: 0 } });
    const res = await clockOutRoute(post("clock-out", { session_id: SID, idempotency_key: KEY }));
    expect(await res.json()).toMatchObject({ status: "ok", duration_seconds: 3600, attendance: { state: "clocked_out" } });
    expect(lastArgs()).toMatchObject({ p_operation: "clock_out", p_session_id: SID, p_idempotency_key: KEY });
  });

  it("clock-out and break keep the 404 that older extension builds expect for an unknown shift", async () => {
    h.reply = fail("no_open_session");
    expect((await clockOutRoute(post("clock-out", { session_id: SID }))).status).toBe(404);
    h.reply = fail("session_mismatch");
    expect((await breakRoute(post("break", { session_id: SID, type: "break_start" }))).status).toBe(404);
  });

  it("break: validates the payload and passes the transition through", async () => {
    expect((await breakRoute(post("break", { session_id: SID, type: "lunch" }))).status).toBe(400);
    expect((await breakRoute(post("break", { type: "break_start" }))).status).toBe(400);
    expect(h.rpc).not.toHaveBeenCalled();
    h.reply = ok({ attendance: state("on_break", { ...session, status: "paused" }) });
    const res = await breakRoute(post("break", { session_id: SID, type: "break_end" }));
    expect(await res.json()).toMatchObject({ status: "ok", attendance: { state: "on_break" } });
    expect(lastArgs()).toMatchObject({ p_operation: "break_end", p_session_id: SID });
  });

  it("conflicts surface as 409 with a plain message", async () => {
    h.reply = fail("idempotency_expired");
    const res = await clockInRoute(post("clock-in", { idempotency_key: KEY }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/too old/);
  });

  it("a thrown error never leaks details", async () => {
    h.rpc.mockImplementation(() => { throw new Error("secret stack"); });
    const res = await clockInRoute(post("clock-in"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });

  it("current: keeps the legacy session shape, hides a shift from another workspace, and adds canonical state", async () => {
    h.reply = { data: { ok: true, attendance: state() }, error: null };
    const body = await (await currentRoute(new Request("http://t/c", { headers: { authorization: "Bearer t" } }))).json();
    expect(body.session).toEqual({ sessionId: SID, organizationId: ORG, status: "active", startedAt: "2026-01-01T00:00:00Z" });
    expect(body.attendance.session.revision).toBe(1);
    h.reply = { data: { ok: true, attendance: state("clocked_in", { ...session, organizationId: "99999999-9999-4999-8999-999999999999" }) }, error: null };
    expect((await (await currentRoute(new Request("http://t/c"))).json()).session).toBeNull();
    h.reply = { data: { ok: false, code: "forbidden" }, error: null };
    expect((await currentRoute(new Request("http://t/c"))).status).toBe(403);
  });
});

describe("dashboard Server Actions are adapters over the same service", () => {
  it("clock in ignores the organization in the form and forwards project, notes and key", async () => {
    const res = await clockIn(form({ organizationId: "99999999-9999-4999-8999-999999999999", projectId: "66666666-6666-4666-8666-666666666666", notes: " ship it ", idempotencyKey: KEY }));
    expect(res).toMatchObject({ success: true, attendance: { state: "clocked_in" } });
    expect(lastArgs()).toMatchObject({
      p_operation: "clock_in", p_source: "dashboard", p_organization_id: ORG,
      p_project_id: "66666666-6666-4666-8666-666666666666", p_notes: "ship it", p_idempotency_key: KEY,
    });
    expect(h.revalidated).toContain("/member");
  });

  it("break, resume and clock out address the shift and use the same operations as the API", async () => {
    await pauseSession(SID, KEY);
    expect(lastArgs()).toMatchObject({ p_operation: "break_start", p_session_id: SID, p_idempotency_key: KEY, p_source: "dashboard" });
    await resumeSession(SID);
    expect(lastArgs()).toMatchObject({ p_operation: "break_end", p_session_id: SID });
    await clockOut(SID);
    expect(lastArgs()).toMatchObject({ p_operation: "clock_out", p_session_id: SID });
    expect(h.revalidated).toContain("/member/history");
  });

  it("reports failures as a short message and never as success", async () => {
    h.reply = fail("no_open_session");
    expect(await clockOut(SID)).toMatchObject({ error: "You're not clocked in.", code: "no_open_session" });
    expect(h.revalidated).toEqual([]);
    h.reply = { data: null, error: { code: "XX000", message: "relation \"work_sessions\" exploded" } };
    const res = await pauseSession(SID);
    expect(res).toMatchObject({ error: "Could not update your shift. Try again." });
    expect(JSON.stringify(res)).not.toContain("work_sessions");
  });

  it("returns an error, not an exception, when signed out", async () => {
    h.user = null;
    expect(await clockIn(form({}))).toMatchObject({ error: "Please sign in again." });
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe("manager time-entry decisions", () => {
  it("go through the audited review function", async () => {
    h.reply = { data: { ok: true, outcome: "applied" }, error: null };
    expect(await approveTimeEntry(EID, ORG, "ok")).toEqual({ success: true });
    expect(h.rpc).toHaveBeenLastCalledWith("attendance_review_entry", { p_entry: EID, p_decision: "approved", p_note: "ok" });
    await rejectTimeEntry(EID, ORG);
    expect(h.rpc).toHaveBeenLastCalledWith("attendance_review_entry", { p_entry: EID, p_decision: "rejected", p_note: null });
  });

  it("refuse non-managers before and after the database check", async () => {
    h.manager = { role: "member", approval_status: "approved" };
    await expect(approveTimeEntry(EID, ORG)).rejects.toThrow(/Forbidden/);
    expect(h.rpc).not.toHaveBeenCalled();
    h.manager = { role: "manager", approval_status: "approved" };
    h.reply = { data: { ok: false, code: "forbidden" }, error: null };
    expect(await approveTimeEntry(EID, ORG)).toMatchObject({ error: expect.any(String) });
  });
});
