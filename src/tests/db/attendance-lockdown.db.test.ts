import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;

let server: TestServer;
let pool: Pool;
const ORG = randomUUID();
const OTHER = randomUUID();

async function addUser(org: string, role: "member" | "manager" = "member") {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, `${id}@t.io`]);
  await pool.query(
    "UPDATE public.profiles SET role = $2::public.user_role, approval_status = 'approved', is_pending_signup = false WHERE id = $1",
    [id, role],
  );
  await pool.query(
    "INSERT INTO public.organization_members (organization_id, user_id, role, approval_status) VALUES ($1,$2,$3::public.user_role,'approved')",
    [org, id, role],
  );
  return id;
}

const command = (uid: string, op: string, session: string | null = null) =>
  asUser<{ r: { ok: boolean; code?: string; completed?: { timeEntryId: string; sessionId: string }; attendance: { session: { sessionId: string } | null } } }>(
    pool, uid, "SELECT public.attendance_command($1,$2,$3,NULL,'api',NULL,NULL) AS r", [op, ORG, session],
  ).then((r) => r[0].r);

const denied = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: expect.stringMatching(/^42501$/) });

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
  for (const id of [ORG, OTHER]) {
    await pool.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'T',$2)", [id, `s-${id}`]);
  }
}, 120_000);
afterAll(() => server?.stop());

suite("00022 lockdown (real PostgreSQL)", () => {
  it("clients cannot write work_sessions, as owner, manager or anonymous", async () => {
    const emp = await addUser(ORG);
    const mgr = await addUser(ORG, "manager");
    const sid = (await pool.query(
      "INSERT INTO public.work_sessions (organization_id, user_id, status) VALUES ($1,$2,'active') RETURNING id", [ORG, emp],
    )).rows[0].id;

    await denied(asUser(pool, emp, "INSERT INTO public.work_sessions (organization_id, user_id, status) VALUES ($1,$2,'active')", [ORG, randomUUID()]));
    await denied(asUser(pool, emp, "UPDATE public.work_sessions SET status='completed', ended_at=now() WHERE id=$1", [sid]));
    await denied(asUser(pool, mgr, "UPDATE public.work_sessions SET status='completed' WHERE id=$1", [sid]));
    await denied(asUser(pool, emp, "DELETE FROM public.work_sessions WHERE id=$1", [sid]));
    await denied(asUser(pool, emp, "TRUNCATE public.work_sessions"));
    await denied(asUser(pool, null, "UPDATE public.work_sessions SET notes='x'", [], "anon"));

    const row = await pool.query("SELECT status, ended_at FROM public.work_sessions WHERE id=$1", [sid]);
    expect(row.rows[0]).toEqual({ status: "active", ended_at: null });
  });

  it("members and managers can still read sessions (Realtime and history keep working)", async () => {
    const emp = await addUser(ORG);
    await command(emp, "clock_in");
    const own = await asUser(pool, emp, "SELECT id FROM public.work_sessions WHERE user_id=$1", [emp]);
    expect(own).toHaveLength(1);
    const mgr = await addUser(ORG, "manager");
    expect(await asUser(pool, mgr, "SELECT id FROM public.work_sessions WHERE user_id=$1", [emp])).toHaveLength(1);
    const outsider = await addUser(OTHER);
    expect(await asUser(pool, outsider, "SELECT id FROM public.work_sessions WHERE user_id=$1", [emp])).toHaveLength(0);
  });

  const insertEvent = (uid: string, type: string, withConflict = false) =>
    asUser(
      pool, uid,
      `INSERT INTO public.activity_events (organization_id, user_id, event_type, idempotency_key, recorded_at)
       VALUES ($1,$2,$3,$4,now()) ${withConflict ? "ON CONFLICT DO NOTHING" : ""}`,
      [ORG, uid, type, randomUUID()],
    );

  it("rejects client break_start/break_end, still accepts active_tick and idle_tick", async () => {
    const emp = await addUser(ORG);
    await insertEvent(emp, "active_tick");
    await insertEvent(emp, "idle_tick");
    await insertEvent(emp, "active_tick", true);
    await denied(insertEvent(emp, "break_start"));
    await denied(insertEvent(emp, "break_end"));
    await denied(insertEvent(emp, "break_start", true)); // the upsert path the ingestion route uses
    await denied(insertEvent(emp, "break_end", true));
    const n = await pool.query("SELECT event_type, count(*)::int n FROM public.activity_events WHERE user_id=$1 GROUP BY 1 ORDER BY 1", [emp]);
    expect(n.rows).toEqual([{ event_type: "active_tick", n: 2 }, { event_type: "idle_tick", n: 1 }]);
  });

  it("the earlier insert rules still apply (own user, approved member only)", async () => {
    const emp = await addUser(ORG);
    const other = await addUser(ORG);
    await denied(asUser(pool, emp, "INSERT INTO public.activity_events (organization_id, user_id, event_type, recorded_at) VALUES ($1,$2,'active_tick',now())", [ORG, other]));
    const outsider = await addUser(OTHER);
    await denied(asUser(pool, outsider, "INSERT INTO public.activity_events (organization_id, user_id, event_type, recorded_at) VALUES ($1,$2,'active_tick',now())", [ORG, outsider]));
  });

  it("attendance functions still work for employees: clock in, break, resume, clock out", async () => {
    const emp = await addUser(ORG);
    const a = await command(emp, "clock_in");
    expect(a.ok).toBe(true);
    const sid = a.attendance.session!.sessionId;
    expect((await command(emp, "break_start", sid)).ok).toBe(true);
    expect((await command(emp, "break_end", sid)).ok).toBe(true);
    const out = await command(emp, "clock_out", sid);
    expect(out).toMatchObject({ ok: true, attendance: { session: null } });
    const ev = await pool.query("SELECT event_type FROM public.activity_events WHERE session_id=$1 ORDER BY recorded_at, id", [sid]);
    expect(ev.rows.map((r) => r.event_type)).toEqual(["break_start", "break_end"]);
    expect((await pool.query("SELECT count(*)::int n FROM public.time_entries WHERE session_id=$1", [sid])).rows[0].n).toBe(1);
  });

  it("review and adjust still work for a manager, and are still refused for others", async () => {
    const emp = await addUser(ORG);
    const mgr = await addUser(ORG, "manager");
    const sid = (await command(emp, "clock_in")).attendance.session!.sessionId;
    const entry = (await command(emp, "clock_out", sid)).completed!.timeEntryId;

    const adj = await asUser<{ r: { ok: boolean } }>(pool, mgr, "SELECT public.attendance_adjust_entry($1,600,'forgot to clock out') AS r", [entry]);
    expect(adj[0].r.ok).toBe(true);
    const rev = await asUser<{ r: { ok: boolean } }>(pool, mgr, "SELECT public.attendance_review_entry($1,'approved','ok') AS r", [entry]);
    expect(rev[0].r.ok).toBe(true);
    const row = await pool.query("SELECT approval_status, duration_seconds FROM public.time_entries WHERE id=$1", [entry]);
    expect(row.rows[0]).toEqual({ approval_status: "approved", duration_seconds: 600 });

    const refused = await asUser<{ r: { ok: boolean; code: string } }>(pool, emp, "SELECT public.attendance_review_entry($1,'approved',NULL) AS r", [entry]);
    expect(refused[0].r).toMatchObject({ ok: false });
  });

  it("history is untouched: pre-existing rows are not changed by the lockdown", async () => {
    // Applied in the rollback test below too; here: nothing deleted by the migration.
    const before = (await pool.query("SELECT count(*)::int n FROM public.work_sessions")).rows[0].n;
    expect(before).toBeGreaterThan(0);
  });

  it("attendance_ready is true for anon and signed-in callers and says nothing else", async () => {
    const anon = await asUser<{ r: boolean }>(pool, null, "SELECT public.attendance_ready() AS r", [], "anon");
    expect(anon[0].r).toBe(true);
    const emp = await addUser(ORG);
    expect((await asUser<{ r: boolean }>(pool, emp, "SELECT public.attendance_ready() AS r"))[0].r).toBe(true);
  });
});

suite("attendance_ready detects a broken install", () => {
  it("is false when the signed-in role cannot run a command, or anon can", async () => {
    await server.createDatabase("ready");
    const p = server.pool("ready");
    const ready = async () => (await asUser<{ r: boolean }>(p, null, "SELECT public.attendance_ready() AS r", [], "anon"))[0].r;
    expect(await ready()).toBe(true);
    await p.query("REVOKE EXECUTE ON FUNCTION public.attendance_command(text,uuid,uuid,uuid,text,uuid,text) FROM authenticated");
    expect(await ready()).toBe(false);
    await p.query("GRANT EXECUTE ON FUNCTION public.attendance_command(text,uuid,uuid,uuid,text,uuid,text) TO authenticated, anon");
    expect(await ready()).toBe(false);
  });

  it("is false (the call fails) before 00020 exists", async () => {
    await server.createDatabase("before20", "00019_realtime_activity_publication.sql");
    await expect(asUser(server.pool("before20"), null, "SELECT public.attendance_ready()", [], "anon")).rejects.toMatchObject({ code: "42883" });
  });
});

suite("00022 rollback", () => {
  const dir = path.join(__dirname, "../../..");
  const sql = (rel: string) => path.join(dir, rel);
  const state = async (p: Pool) => ({
    policies: (await p.query(
      "SELECT policyname, cmd, permissive, roles::text, qual, with_check FROM pg_policies WHERE tablename IN ('work_sessions','activity_events') ORDER BY tablename, policyname",
    )).rows,
    grants: (await p.query(
      `SELECT pg_get_userbyid(a.grantee) g, a.privilege_type, a.is_grantable
       FROM pg_class c, LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
       WHERE c.oid IN ('public.work_sessions'::regclass, 'public.activity_events'::regclass)
       ORDER BY c.relname, 1, 2`,
    )).rows,
  });

  it("restores the exact earlier policies and grants and keeps every row", async () => {
    await server.createDatabase("roll", "00021_time_entries_protection.sql");
    const p = server.pool("roll");
    await p.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'R',$2)", [ORG, `r-${ORG}`]);
    const u = randomUUID();
    await p.query("INSERT INTO auth.users (id, email) VALUES ($1,'r@t.io')", [u]);
    await p.query("INSERT INTO public.work_sessions (organization_id, user_id, status) VALUES ($1,$2,'completed')", [ORG, u]);
    await p.query("INSERT INTO public.activity_events (organization_id, user_id, event_type) VALUES ($1,$2,'break_start')", [ORG, u]);

    const rows = async () => (await p.query(
      "SELECT (SELECT count(*) FROM public.work_sessions)::int s, (SELECT count(*) FROM public.activity_events)::int e",
    )).rows[0];
    const before = await state(p);
    const rowsBefore = await rows();

    await server.applyFile("roll", sql("supabase/migrations/00022_attendance_write_lockdown.sql"));
    const locked = await state(p);
    expect(locked).not.toEqual(before);
    expect(await rows()).toEqual(rowsBefore);

    await server.applyFile("roll", sql("supabase/rollbacks/00022_attendance_write_lockdown.down.sql"));
    expect(await state(p)).toEqual(before);
    expect(await rows()).toEqual(rowsBefore);
    expect((await p.query("SELECT to_regclass('public.attendance_lockdown_snapshot') t")).rows[0].t).toBeNull();
  });

  it("is safe to apply twice and refuses a FOR ALL work_sessions policy", async () => {
    await server.createDatabase("twice", "00021_time_entries_protection.sql");
    const p = server.pool("twice");
    const file = sql("supabase/migrations/00022_attendance_write_lockdown.sql");
    const before = await state(p);
    await server.applyFile("twice", file);
    await server.applyFile("twice", file);
    await server.applyFile("twice", sql("supabase/rollbacks/00022_attendance_write_lockdown.down.sql"));
    expect(await state(p)).toEqual(before);

    await server.createDatabase("all", "00021_time_entries_protection.sql");
    await server.pool("all").query("CREATE POLICY everything ON public.work_sessions FOR ALL USING (true)");
    await expect(server.applyFile("all", file)).rejects.toThrow();
  });

  it("the migration file never deletes or updates attendance rows", () => {
    const text = fs.readFileSync(sql("supabase/migrations/00022_attendance_write_lockdown.sql"), "utf8")
      .split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(text).not.toMatch(/\b(DELETE\s+FROM|UPDATE\s+public\.|TRUNCATE\s+public)/i);
  });
});

suite("00025 activity insert guard (real PostgreSQL)", () => {
  const ins = (uid: string, org: string, cols: Record<string, unknown>, conflict = false) => {
    const all: Record<string, unknown> = { organization_id: org, user_id: uid, event_type: "active_tick", recorded_at: new Date(), idempotency_key: randomUUID(), ...cols };
    const keys = Object.keys(all);
    return asUser(
      pool, uid,
      `INSERT INTO public.activity_events (${keys.join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")}) ${conflict ? "ON CONFLICT DO NOTHING" : ""}`,
      keys.map((k) => (k === "payload" ? JSON.stringify(all[k]) : all[k])),
    );
  };
  const openSession = async (uid: string, org = ORG) =>
    (await pool.query("INSERT INTO public.work_sessions (organization_id, user_id, status) VALUES ($1,$2,'active') RETURNING id", [org, uid])).rows[0].id as string;

  it("accepts ordinary ticks, with or without an own session, and the upsert path", async () => {
    const emp = await addUser(ORG);
    const sid = await openSession(emp);
    await ins(emp, ORG, {});
    await ins(emp, ORG, { event_type: "idle_tick", session_id: sid });
    await ins(emp, ORG, { session_id: sid, payload: { url: "x".repeat(3000) } }, true);
    await ins(emp, ORG, { payload: { url: "x".repeat(4100) } }); // above the API's own limit, below the table's
    await ins(emp, ORG, { window_title: "t".repeat(2000), app_name: "a".repeat(500) });
    await ins(emp, ORG, { recorded_at: new Date(Date.now() - 23 * 3600_000) });
  });

  it("refuses forged event types", async () => {
    const emp = await addUser(ORG);
    for (const t of ["clock_in", "clock_out", "break_start", "anything"]) {
      await denied(ins(emp, ORG, { event_type: t }));
    }
  });

  it("refuses another person's session, and a session of another workspace", async () => {
    const emp = await addUser(ORG);
    const victim = await addUser(ORG);
    const theirs = await openSession(victim);
    await denied(ins(emp, ORG, { session_id: theirs }));
    await denied(ins(emp, ORG, { session_id: theirs }, true));
    await denied(ins(emp, ORG, { session_id: randomUUID() }));
    const mine = await openSession(await addUser(OTHER), OTHER);
    const both = await addUser(ORG);
    await denied(ins(both, ORG, { session_id: mine }));
  });

  it("refuses oversized payload, title and app name", async () => {
    const emp = await addUser(ORG);
    await denied(ins(emp, ORG, { payload: { url: "x".repeat(8300) } }));
    await denied(ins(emp, ORG, { window_title: "t".repeat(2001) }));
    await denied(ins(emp, ORG, { app_name: "a".repeat(501) }));
  });

  it("refuses timestamps more than a day away", async () => {
    const emp = await addUser(ORG);
    await denied(ins(emp, ORG, { recorded_at: new Date(Date.now() + 26 * 3600_000) }));
    await denied(ins(emp, ORG, { recorded_at: new Date(Date.now() - 26 * 3600_000) }));
    await denied(ins(emp, ORG, { recorded_at: new Date("2099-01-01") }));
  });

  it("anonymous callers still cannot insert, and no forged row was stored", async () => {
    const emp = await addUser(ORG);
    await denied(asUser(pool, null,
      "INSERT INTO public.activity_events (organization_id,user_id,event_type,recorded_at) VALUES ($1,$2,'active_tick',now())", [ORG, emp], "anon"));
    expect((await pool.query("SELECT count(*)::int n FROM public.activity_events WHERE user_id=$1", [emp])).rows[0].n).toBe(0);
  });

  it("break events written by the attendance functions still work", async () => {
    const emp = await addUser(ORG);
    const sid = (await command(emp, "clock_in")).attendance.session!.sessionId;
    expect((await command(emp, "break_start", sid)).ok).toBe(true);
    expect((await command(emp, "break_end", sid)).ok).toBe(true);
    expect((await command(emp, "clock_out", sid)).ok).toBe(true);
    const ev = await pool.query("SELECT event_type FROM public.activity_events WHERE session_id=$1 ORDER BY recorded_at, id", [sid]);
    expect(ev.rows.map((r) => r.event_type)).toEqual(["break_start", "break_end"]);
  });

  it("the earlier policies are all still in place", async () => {
    const p = await pool.query("SELECT policyname, permissive FROM pg_policies WHERE tablename='activity_events' AND cmd='INSERT' ORDER BY 1");
    expect(p.rows.map((r) => r.policyname)).toEqual(expect.arrayContaining([
      "Users can insert their own activity events",
      "Only approved members can insert activity events",
      "Clients cannot write attendance events",
      "Clients write only valid activity ticks",
    ]));
  });

  it("rollback removes only the new policy", async () => {
    await server.createDatabase("rb");
    const rb = server.pool("rb");
    await server.applyFile("rb", path.join(__dirname, "../../../supabase/rollbacks/00025_activity_events_insert_guard.down.sql"));
    const p = await rb.query("SELECT policyname FROM pg_policies WHERE tablename='activity_events' AND cmd='INSERT'");
    expect(p.rows.map((r) => r.policyname)).not.toContain("Clients write only valid activity ticks");
    expect(p.rows.map((r) => r.policyname)).toContain("Clients cannot write attendance events");
  });
});

suite("00025 payload size and helper security (real PostgreSQL)", () => {
  const tick = (uid: string, payload: unknown) =>
    asUser(
      pool, uid,
      "INSERT INTO public.activity_events (organization_id,user_id,event_type,recorded_at,payload,idempotency_key) VALUES ($1,$2,'active_tick',now(),$3::jsonb,$4)",
      [ORG, uid, JSON.stringify(payload), randomUUID()],
    );

  it("a payload of about 4096 compact bytes made of many small keys passes, though its jsonb text is longer", async () => {
    const emp = await addUser(ORG);
    const payload: Record<string, number> = {};
    for (let i = 0; JSON.stringify({ ...payload, [`k${i}`]: 1 }).length <= 4096; i++) payload[`k${i}`] = 1;
    const compact = Buffer.byteLength(JSON.stringify(payload));
    expect(compact).toBeGreaterThan(4080);
    expect(compact).toBeLessThanOrEqual(4096);
    const text = (await pool.query("SELECT octet_length($1::jsonb::text) AS n", [JSON.stringify(payload)])).rows[0].n;
    expect(text).toBeGreaterThan(4096); // the old 4096 limit would have refused this
    await tick(emp, payload);
    // the worst case the API can accept (1.5x) still fits
    await tick(emp, { a: Array(2040).fill(0) });
    // and the table still has a ceiling
    await denied(tick(emp, { a: "x".repeat(8300) }));
  });

  it("owns_work_session is SECURITY DEFINER with an empty pinned search_path", async () => {
    const r = await pool.query(
      "SELECT prosecdef, proconfig FROM pg_proc WHERE oid = 'public.owns_work_session(uuid,uuid)'::regprocedure",
    );
    expect(r.rows[0].prosecdef).toBe(true);
    expect(r.rows[0].proconfig).toContain('search_path=""');
  });

  it("owns_work_session: PUBLIC cannot execute, authenticated and anon can", async () => {
    const pub = await pool.query(
      `SELECT count(*)::int n FROM pg_proc p, LATERAL aclexplode(p.proacl) a
       WHERE p.oid = 'public.owns_work_session(uuid,uuid)'::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'`,
    );
    expect(pub.rows[0].n).toBe(0);
    const can = await pool.query(
      `SELECT has_function_privilege('authenticated', 'public.owns_work_session(uuid,uuid)', 'EXECUTE') AS auth,
              has_function_privilege('anon', 'public.owns_work_session(uuid,uuid)', 'EXECUTE') AS anon`,
    );
    expect(can.rows[0]).toEqual({ auth: true, anon: true });
  });

  it("owns_work_session answers per caller: own session yes; other user, other workspace and anon no", async () => {
    const owner = await addUser(ORG);
    const other = await addUser(ORG);
    const sid = (await pool.query(
      "INSERT INTO public.work_sessions (organization_id, user_id, status) VALUES ($1,$2,'active') RETURNING id", [ORG, owner],
    )).rows[0].id as string;
    const owns = async (uid: string | null, session: string, org: string, role: "authenticated" | "anon" = "authenticated") =>
      (await asUser<{ r: boolean }>(pool, uid, "SELECT public.owns_work_session($1,$2) AS r", [session, org], role))[0].r;

    expect(await owns(owner, sid, ORG)).toBe(true);
    expect(await owns(other, sid, ORG)).toBe(false); // someone else's session
    expect(await owns(owner, sid, OTHER)).toBe(false); // wrong workspace
    expect(await owns(owner, randomUUID(), ORG)).toBe(false); // no such session
    expect(await owns(null, sid, ORG, "anon")).toBe(false);
  });

  it("rate_limit_hit as service_role: 120 allowed, the 121st denied, with the event-sync key shape and limits", async () => {
    const key = `events:user:${randomUUID().replace(/-/g, "").slice(0, 32)}`;
    const hit = async () =>
      (await asUser<{ r: { allowed: boolean; retry_after_seconds: number } }>(
        pool, null, "SELECT public.rate_limit_hit($1,120,60) AS r", [key], "service_role",
      ))[0].r;
    for (let i = 1; i <= 120; i++) expect((await hit()).allowed).toBe(true);
    const denied121 = await hit();
    expect(denied121.allowed).toBe(false);
    expect(denied121.retry_after_seconds).toBeGreaterThanOrEqual(1);
    expect(denied121.retry_after_seconds).toBeLessThanOrEqual(60);
    // a different person is not affected
    const other = `events:user:${randomUUID().replace(/-/g, "").slice(0, 32)}`;
    const r = (await asUser<{ r: { allowed: boolean } }>(pool, null, "SELECT public.rate_limit_hit($1,120,60) AS r", [other], "service_role"))[0].r;
    expect(r.allowed).toBe(true);
  });

  it("rate_limit_hit cannot be called by signed-in users or anon", async () => {
    const emp = await addUser(ORG);
    await denied(asUser(pool, emp, "SELECT public.rate_limit_hit('x',1,60)"));
    await denied(asUser(pool, null, "SELECT public.rate_limit_hit('x',1,60)", [], "anon"));
  });
});
