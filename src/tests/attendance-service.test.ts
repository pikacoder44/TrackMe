import type { SupabaseClient, User } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  role: { role: "member", organizationId: "22222222-2222-4222-8222-222222222222", approvalStatus: "approved", isPendingSignup: false } as Record<string, unknown>,
}));
vi.mock("@/lib/auth-rbac", () => ({ resolveUserSystemRole: async () => h.role }));

import {
  adjustTimeEntry,
  getAttendance,
  resolveAttendanceContext,
  reviewTimeEntry,
  runAttendanceCommand,
  sourceForRequest,
  type AttendanceContext,
} from "@/lib/attendance";

const ORG = "22222222-2222-4222-8222-222222222222";
const SID = "33333333-3333-4333-8333-333333333333";
const KEY = "44444444-4444-4444-8444-444444444444";
const user = { id: "11111111-1111-4111-8111-111111111111" } as User;
const ctx: AttendanceContext = { user, organizationId: ORG, trackStatus: "approved" };

const state = (s: "clocked_out" | "clocked_in" | "on_break" = "clocked_in") => ({
  state: s, session: null, asOf: "2026-01-01T00:00:00Z",
});

function client(reply: { data?: unknown; error?: { code?: string; message?: string } | null }) {
  const rpc = vi.fn(async () => ({ data: reply.data ?? null, error: reply.error ?? null }));
  return { supabase: { rpc, auth: { getUser: async () => ({ data: { user }, error: null }) } } as unknown as SupabaseClient, rpc };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

describe("runAttendanceCommand", () => {
  it("calls the database function with the verified workspace, never one from the caller", async () => {
    const { supabase, rpc } = client({ data: { ok: true, operation: "clock_in", outcome: "applied", replayed: false, attendance: state() } });
    const res = await runAttendanceCommand(supabase, ctx, { operation: "clock_in", source: "dashboard", idempotencyKey: KEY, notes: "  hi " });
    expect(rpc).toHaveBeenCalledWith("attendance_command", {
      p_operation: "clock_in", p_organization_id: ORG, p_session_id: null,
      p_idempotency_key: KEY, p_source: "dashboard", p_project_id: null, p_notes: "hi",
    });
    expect(res).toMatchObject({ ok: true, status: 201, outcome: "applied", replayed: false });
  });

  it("answers 200 for repeats and replays, 201 only for a new shift", async () => {
    const make = (outcome: string, replayed = false) =>
      client({ data: { ok: true, outcome, replayed, attendance: state() } }).supabase;
    expect((await runAttendanceCommand(make("noop"), ctx, { operation: "clock_in", source: "api" })).status).toBe(200);
    expect((await runAttendanceCommand(make("applied", true), ctx, { operation: "clock_in", source: "api" })).status).toBe(200);
    expect((await runAttendanceCommand(make("applied"), ctx, { operation: "break_start", source: "api", sessionId: SID })).status).toBe(200);
  });

  it("rejects malformed ids and oversized notes without touching the database", async () => {
    const { supabase, rpc } = client({});
    for (const input of [
      { sessionId: "nope" }, { idempotencyKey: "x" }, { projectId: "1" }, { notes: "x".repeat(1001) },
    ]) {
      expect(await runAttendanceCommand(supabase, ctx, { operation: "clock_in", source: "api", ...input }))
        .toMatchObject({ ok: false, status: 400, code: "invalid_request" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["no_open_session", 409, "You're not clocked in."],
    ["session_mismatch", 409, "That shift is no longer open."],
    ["open_session_other_workspace", 409, "You're clocked in to another workspace."],
    ["idempotency_conflict", 409, undefined],
    ["idempotency_expired", 409, undefined],
    ["invalid_project", 400, "Choose a valid project."],
  ])("maps the database answer %s to HTTP %i with a plain message", async (code, status, message) => {
    const { supabase } = client({ data: { ok: false, code, attendance: state("clocked_out") } });
    const res = await runAttendanceCommand(supabase, ctx, { operation: "clock_out", source: "api", sessionId: SID });
    expect(res).toMatchObject({ ok: false, status, code, attendance: { state: "clocked_out" } });
    if (message && !res.ok) expect(res.message).toBe(message);
  });

  it("explains a refusal from the account state, not the database", async () => {
    const { supabase } = client({ data: { ok: false, code: "forbidden" } });
    const pending = await runAttendanceCommand(supabase, { ...ctx, trackStatus: "pending" }, { operation: "clock_in", source: "api" });
    expect(pending).toMatchObject({ ok: false, status: 403, approvalStatus: "pending", message: "Your account is waiting for manager approval." });
    const rejected = await runAttendanceCommand(supabase, { ...ctx, trackStatus: "rejected" }, { operation: "clock_in", source: "api" });
    expect(rejected).toMatchObject({ status: 403, message: "Your request was not approved." });
  });

  it("still calls the database for accounts without a workspace so the attempt is recorded", async () => {
    const { supabase, rpc } = client({ data: { ok: false, code: "forbidden" } });
    const res = await runAttendanceCommand(supabase, { ...ctx, organizationId: null, trackStatus: "no_team" }, { operation: "clock_in", source: "api" });
    expect(rpc).toHaveBeenCalledWith("attendance_command", expect.objectContaining({ p_organization_id: null }));
    expect(res).toMatchObject({ ok: false, status: 403 });
  });

  it.each([["28000", 401], ["42501", 403], ["22023", 400]])("maps raised database error %s to %i", async (code, status) => {
    const { supabase } = client({ error: { code, message: "internal detail" } });
    const res = await runAttendanceCommand(supabase, ctx, { operation: "clock_in", source: "api" });
    expect(res).toMatchObject({ ok: false, status });
  });

  it("never shows raw database errors", async () => {
    const { supabase } = client({ error: { code: "XX000", message: 'relation "work_sessions" violates secret' } });
    const res = await runAttendanceCommand(supabase, ctx, { operation: "clock_in", source: "api" });
    expect(res).toMatchObject({ ok: false, status: 500, message: "Could not update your shift. Try again." });
    expect(JSON.stringify(res)).not.toContain("work_sessions");
  });

  it("treats an unreadable answer as an internal error, never as success", async () => {
    for (const data of [null, "ok", {}, { ok: "yes" }]) {
      const res = await runAttendanceCommand(client({ data }).supabase, ctx, { operation: "clock_in", source: "api" });
      expect(res).toMatchObject({ ok: false, status: 500 });
    }
  });

  it("an unknown code from the database is not passed through", async () => {
    const res = await runAttendanceCommand(client({ data: { ok: false, code: "drop_table" } }).supabase, ctx, { operation: "clock_in", source: "api" });
    expect(res).toMatchObject({ ok: false, code: "internal" });
  });

  it("returns the completed shift on clock-out", async () => {
    const completed = { sessionId: SID, timeEntryId: KEY, durationSeconds: 60, breakSeconds: 0, endedAt: "x", flagReason: null };
    const res = await runAttendanceCommand(client({ data: { ok: true, outcome: "applied", attendance: state("clocked_out"), completed } }).supabase, ctx, { operation: "clock_out", source: "api", sessionId: SID });
    expect(res).toMatchObject({ ok: true, completed });
  });
});

describe("getAttendance", () => {
  it("reads the canonical state for the verified workspace", async () => {
    const { supabase, rpc } = client({ data: { ok: true, attendance: state("on_break") } });
    expect(await getAttendance(supabase, ctx)).toMatchObject({ ok: true, attendance: { state: "on_break" } });
    expect(rpc).toHaveBeenCalledWith("attendance_current", { p_organization_id: ORG });
  });
});

describe("resolveAttendanceContext", () => {
  const request = (headers: Record<string, string> = {}) => new Request("http://t/x", { headers });

  it("is null without a signed-in user", async () => {
    const supabase = { auth: { getUser: async () => ({ data: { user: null }, error: { message: "x" } }) } } as unknown as SupabaseClient;
    expect(await resolveAttendanceContext(supabase, request())).toBeNull();
    expect(await resolveAttendanceContext(supabase, null)).toBeNull();
  });

  it("uses the bearer token for the extension and the session for the dashboard", async () => {
    const getUser = vi.fn(async () => ({ data: { user }, error: null }));
    const supabase = { auth: { getUser } } as unknown as SupabaseClient;
    await resolveAttendanceContext(supabase, request({ authorization: "Bearer abc" }));
    expect(getUser).toHaveBeenLastCalledWith("abc");
    await resolveAttendanceContext(supabase, null);
    expect(getUser).toHaveBeenLastCalledWith();
  });

  it("keeps the workspace and status of a pending member so the denial can be recorded", async () => {
    h.role = { role: "member", organizationId: ORG, approvalStatus: "pending", isPendingSignup: true };
    const supabase = { auth: { getUser: async () => ({ data: { user }, error: null }) } } as unknown as SupabaseClient;
    expect(await resolveAttendanceContext(supabase, null)).toMatchObject({ organizationId: ORG, trackStatus: "pending" });
    h.role = { role: "super_admin", organizationId: null, approvalStatus: "approved", isPendingSignup: false };
    expect(await resolveAttendanceContext(supabase, null)).toMatchObject({ organizationId: null, trackStatus: "not_allowed" });
  });
});

describe("source", () => {
  it("a bearer token means the extension, anything else is the plain API", () => {
    expect(sourceForRequest(new Request("http://t", { headers: { authorization: "Bearer x" } }))).toBe("extension");
    expect(sourceForRequest(new Request("http://t"))).toBe("api");
  });
});

describe("manager review and adjustment", () => {
  it("maps outcomes and refusals, and validates before calling the database", async () => {
    const ok = client({ data: { ok: true, outcome: "applied" } });
    expect(await reviewTimeEntry(ok.supabase, { entryId: SID, decision: "approved", note: " fine " })).toEqual({ ok: true, outcome: "applied" });
    expect(ok.rpc).toHaveBeenCalledWith("attendance_review_entry", { p_entry: SID, p_decision: "approved", p_note: "fine" });
    expect(await reviewTimeEntry(ok.supabase, { entryId: "bad", decision: "approved" })).toMatchObject({ ok: false, status: 400 });
    for (const [code, status] of [["forbidden", 403], ["own_entry", 403], ["already_reviewed", 409], ["reason_required", 400]] as const) {
      const res = await adjustTimeEntry(client({ data: { ok: false, code } }).supabase, { entryId: SID, durationSeconds: 60, reason: "x" });
      expect(res).toMatchObject({ ok: false, status, code });
    }
    expect(await adjustTimeEntry(ok.supabase, { entryId: SID, durationSeconds: 1.5, reason: "x" })).toMatchObject({ status: 400 });
  });
});
