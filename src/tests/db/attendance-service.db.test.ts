import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

// The real service, routes and Server Actions against real PostgreSQL.
const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;

const h = vi.hoisted(() => ({
  pool: null as unknown as import("pg").Pool,
  asUser: null as unknown as typeof import("./harness").asUser,
  current: "" as string,
  roles: new Map<string, Record<string, unknown>>(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: h.current } }, error: null }) },
    // Just enough of a query builder for the manager pre-check (equality filters).
    from: (table: string) => {
      const where: Array<[string, unknown]> = [];
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          where.push([k, v]);
          return q;
        },
        single: async () => {
          const cond = where.map(([k], i) => `${k} = $${i + 1}`).join(" AND ");
          const sql = `SELECT * FROM public.${table} WHERE ${cond} LIMIT 1`;
          const res = await h.pool.query(sql, where.map(([, v]) => v));
          return { data: res.rows[0] ?? null };
        },
      };
      return q;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      const keys = Object.keys(args);
      const sql = `SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`;
      try {
        const rows = await h.asUser<{ r: unknown }>(h.pool, h.current, sql, keys.map((k) => args[k]));
        return { data: rows[0].r, error: null };
      } catch (e) {
        return { data: null, error: { code: (e as { code?: string }).code, message: (e as Error).message } };
      }
    },
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({ resolveUserSystemRole: async (_: unknown, u: { id: string }) => h.roles.get(u.id) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { POST as clockInRoute } from "@/app/api/v1/sessions/clock-in/route";
import { POST as clockOutRoute } from "@/app/api/v1/sessions/clock-out/route";
import { POST as breakRoute } from "@/app/api/v1/sessions/break/route";
import { GET as currentRoute } from "@/app/api/v1/sessions/current/route";
import { clockIn, clockOut, pauseSession, resumeSession } from "@/app/dashboard/actions";
import { approveTimeEntry } from "@/app/manager/members/actions";

let server: TestServer;
let pool: Pool;
const ORG = randomUUID();

const req = (path: string, body?: unknown, bearer = true) =>
  new Request(`http://t/api/v1/sessions/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(bearer ? { authorization: "Bearer t" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const fd = (v: Record<string, string> = {}) => { const f = new FormData(); Object.entries(v).forEach(([k, x]) => f.set(k, x)); return f; };
const count = async (sql: string, p: unknown[] = []) => Number((await pool.query(sql, p)).rows[0].n);

async function newUser(opts: { approved?: boolean; role?: string } = {}) {
  const id = randomUUID();
  const approved = opts.approved ?? true;
  const role = opts.role ?? "member";
  await pool.query("INSERT INTO auth.users (id, email) VALUES ($1,$2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role=$2::public.user_role, approval_status=$3::public.approval_status, is_pending_signup=$4 WHERE id=$1", [id, role, approved ? "approved" : "pending", !approved]);
  await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4::public.approval_status)", [ORG, id, role, approved ? "approved" : "pending"]);
  h.roles.set(id, { role, organizationId: ORG, approvalStatus: approved ? "approved" : "pending", isPendingSignup: !approved });
  h.current = id;
  return id;
}

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
  h.pool = pool;
  h.asUser = asUser;
  await pool.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'A',$2)", [ORG, `s-${ORG}`]);
}, 120_000);
afterAll(() => server?.stop());
beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

suite("shared attendance service end to end (real PostgreSQL)", () => {
  it("dashboard and extension operate on one shift and agree at every step", async () => {
    const u = await newUser();
    const started = await clockIn(fd({ organizationId: randomUUID() })); // form org is ignored
    expect(started).toMatchObject({ success: true, attendance: { state: "clocked_in" } });
    const sid = (started as { attendance: { session: { sessionId: string } } }).attendance.session.sessionId;

    const seen = await (await currentRoute(req("current"))).json();
    expect(seen.session).toMatchObject({ sessionId: sid, status: "active" });

    const again = await clockInRoute(req("clock-in", {}));
    expect(again.status).toBe(200); // already clocked in: same shift, not a new one
    expect((await again.json()).sessionId).toBe(sid);

    expect(await pauseSession(sid)).toMatchObject({ success: true, attendance: { state: "on_break" } });
    expect((await (await currentRoute(req("current"))).json()).session.status).toBe("paused");
    expect((await breakRoute(req("break", { session_id: sid, type: "break_end" }))).status).toBe(200);
    expect((await (await currentRoute(req("current"))).json()).attendance.state).toBe("clocked_in");

    const out = await clockOutRoute(req("clock-out", { session_id: sid }));
    expect(await out.json()).toMatchObject({ status: "ok", attendance: { state: "clocked_out" } });
    expect(await clockOut(sid)).toMatchObject({ success: true, attendance: { state: "clocked_out" } }); // retry from the other client
    expect(await count("SELECT count(*) n FROM public.time_entries WHERE user_id=$1", [u])).toBe(1);

    const sources = (await pool.query("SELECT operation, source, outcome FROM public.attendance_audit WHERE user_id=$1 ORDER BY id", [u])).rows;
    expect(sources.map((r) => `${r.operation}:${r.source}:${r.outcome}`)).toEqual([
      "clock_in:dashboard:applied", "clock_in:extension:noop", "break_start:dashboard:applied",
      "break_end:extension:applied", "clock_out:extension:applied", "clock_out:dashboard:noop",
    ]);
  });

  it("a break taken on the dashboard is deducted exactly like one taken from the API", async () => {
    for (const via of ["dashboard", "api"] as const) {
      const u = await newUser();
      const sid = ((await clockIn(fd())) as { attendance: { session: { sessionId: string } } }).attendance.session.sessionId;
      await pool.query("UPDATE public.work_sessions SET started_at = now() - interval '2 hours' WHERE id=$1", [sid]);
      if (via === "dashboard") await pauseSession(sid);
      else await breakRoute(req("break", { session_id: sid, type: "break_start" }));
      await pool.query("UPDATE public.activity_events SET recorded_at = now() - interval '90 minutes' WHERE session_id=$1 AND event_type='break_start'", [sid]);
      if (via === "dashboard") await resumeSession(sid);
      else await breakRoute(req("break", { session_id: sid, type: "break_end" }));
      await pool.query("UPDATE public.activity_events SET recorded_at = now() - interval '60 minutes' WHERE session_id=$1 AND event_type='break_end'", [sid]);
      const res = await (await clockOutRoute(req("clock-out", { session_id: sid }))).json();
      expect(res.completed.breakSeconds).toBe(1800);
      expect(Math.abs(res.duration_seconds - 5400)).toBeLessThanOrEqual(2);
      expect(u).toBeTruthy();
    }
  });

  it("40 simultaneous clock-ins from both clients create exactly one shift", async () => {
    const u = await newUser();
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? clockIn(fd()) : clockInRoute(req("clock-in", {})))),
    );
    expect(results.every((r) => ("success" in r ? r.success : (r as Response).ok))).toBe(true);
    expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id=$1", [u])).toBe(1);
    expect(await count("SELECT count(*) n FROM public.attendance_audit WHERE user_id=$1 AND outcome='applied'", [u])).toBe(1);
  });

  it("retries: same key replays, an expired key is refused with a clear message, a fresh key is a new action", async () => {
    const u = await newUser();
    const key = randomUUID();
    const first = await clockInRoute(req("clock-in", { idempotency_key: key }));
    expect(first.status).toBe(201);
    const retry = await clockInRoute(req("clock-in", { idempotency_key: key }));
    expect(await retry.json()).toMatchObject({ replayed: true });
    const sid = (await currentRoute(req("current")).then((r) => r.json())).session.sessionId;
    await clockOutRoute(req("clock-out", { session_id: sid }));
    await pool.query("UPDATE public.attendance_commands SET created_at = now() - interval '8 days' WHERE user_id=$1", [u]);
    const late = await clockInRoute(req("clock-in", { idempotency_key: key }));
    expect(late.status).toBe(409);
    expect((await late.json()).error).toMatch(/too old/);
    expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id=$1", [u])).toBe(1);
    expect((await clockInRoute(req("clock-in", { idempotency_key: randomUUID() }))).status).toBe(201);
  });

  it("refusals and failed transitions are durable and visible after the response", async () => {
    const pending = await newUser({ approved: false });
    const res = await clockInRoute(req("clock-in", {}));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ approval_status: "pending", error: "Your account is waiting for manager approval." });
    const member = await newUser();
    expect((await clockOutRoute(req("clock-out", { session_id: randomUUID() }))).status).toBe(404);
    expect(await clockOut(randomUUID())).toMatchObject({ error: "You're not clocked in." });
    const rows = (await pool.query("SELECT user_id, outcome, detail->>'code' AS code FROM public.attendance_audit WHERE outcome='rejected' AND user_id = ANY($1) ORDER BY id", [[pending, member]])).rows;
    expect(rows).toEqual([
      { user_id: pending, outcome: "rejected", code: "forbidden" },
      { user_id: member, outcome: "rejected", code: "no_open_session" },
      { user_id: member, outcome: "rejected", code: "no_open_session" },
    ]);
  });

  it("never closes or alters a long-running shift", async () => {
    const u = await newUser();
    const sid = ((await clockIn(fd())) as { attendance: { session: { sessionId: string } } }).attendance.session.sessionId;
    await pool.query("UPDATE public.work_sessions SET started_at = now() - interval '60 hours' WHERE id=$1", [sid]);
    const before = (await pool.query("SELECT started_at FROM public.work_sessions WHERE id=$1", [sid])).rows[0];
    const cur = await (await currentRoute(req("current"))).json();
    expect(cur.attendance.session).toMatchObject({ sessionId: sid, stale: true });
    await clockInRoute(req("clock-in", {}));
    const row = (await pool.query("SELECT status, started_at, ended_at FROM public.work_sessions WHERE id=$1", [sid])).rows[0];
    expect(row).toMatchObject({ status: "active", ended_at: null });
    expect(row.started_at).toEqual(before.started_at);
    expect(u).toBeTruthy();
  });

  it("manager decisions are permission-checked and audited end to end", async () => {
    const emp = await newUser();
    const sid = ((await clockIn(fd())) as { attendance: { session: { sessionId: string } } }).attendance.session.sessionId;
    const out = await (await clockOutRoute(req("clock-out", { session_id: sid }))).json();
    const entry = out.completed.timeEntryId as string;
    // The employee cannot approve their own time.
    await expect(approveTimeEntry(entry, ORG)).rejects.toThrow(/Forbidden/);
    const mgr = await newUser({ role: "manager" });
    await pool.query("UPDATE public.organization_members SET approval_status='approved' WHERE user_id=$1", [mgr]);
    expect(await approveTimeEntry(entry, ORG, "ok")).toEqual({ success: true });
    const row = (await pool.query("SELECT approval_status, reviewed_by FROM public.time_entries WHERE id=$1", [entry])).rows[0];
    expect(row).toEqual({ approval_status: "approved", reviewed_by: mgr });
    expect(emp).toBeTruthy();
  });
});
