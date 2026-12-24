import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

// Joining or being approved while a schedule is being saved (00034): nobody may
// clock in under the hours that are about to be replaced, or escape the cap.
const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;

let server: TestServer;
let pool: Pool;
let org: string, mgr: string, co: string;

type Json = Record<string, unknown> & { ok?: boolean; code?: string; requestId?: string };
type Days = { weekday: number; start: string; end: string }[];
type Command = [uid: string, sql: string, params: unknown[]];
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
// Read the clock once: a schedule rebuilt a minute later would be "moved hours",
// which waits for approval instead of applying.
const NOW = Date.now();
const hm = (h: number) => iso(NOW + h * HOUR).slice(11, 16);
const day = (h: number) => new Date(NOW + h * HOUR).getUTCDay();

const rows = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
/** An account with no team yet. */
async function account(role = "member") {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role=$2::public.user_role, approval_status='approved', is_pending_signup=false WHERE id=$1", [id, role]);
  return id;
}
const join = (u: string, role = "member", status = "approved", o = org) =>
  pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4::public.approval_status)", [o, u, role, status]);
const approve = (u: string) => pool.query("UPDATE public.organization_members SET approval_status='approved' WHERE organization_id=$1 AND user_id=$2", [org, u]);
const user = async (role = "member") => { const id = await account(role); await join(id, role); return id; };
async function addOrg() {
  const id = randomUUID();
  await pool.query("INSERT INTO public.organizations (id,name,slug) VALUES ($1,'T',$2)", [id, `s-${id}`]);
  return id;
}

const call = async (...[uid, sql, params]: Command) => (await asUser<{ r: Json }>(pool, uid, `SELECT ${sql} r`, params))[0].r;
const SAVE = "public.shift_schedule_save($1,$2,'UTC',$3::jsonb)";
const saving = (days: Days, enabled = true, o = org): Command => [mgr, SAVE, [o, enabled, JSON.stringify(days)]];
const clockIn = (u: string, o = org): Command => [u, "public.attendance_command('clock_in',$1,NULL,NULL,'dashboard')", [o]];
const approving = (id: string): Command => [co, "public.shift_schedule_decide($1,'approved')", [id]];

/** A command run in its own transaction that stays open until `commit`. */
async function hold(...[uid, sql, params]: Command) {
  const client: PoolClient = await pool.connect();
  await client.query("BEGIN");
  await client.query("SET LOCAL ROLE authenticated");
  await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [uid]);
  const result = (await client.query(`SELECT ${sql} r`, params)).rows[0].r as Json;
  return { result, commit: async () => { await client.query("COMMIT"); client.release(); } };
}
/** True once a command is waiting for a lock; false once it finished without waiting. */
async function waits(running: Promise<unknown>) {
  let done = false;
  void running.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 200 && !done; i++) {
    if ((await rows("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted")).length) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
}

const today = () => ({ weekday: day(-2), start: hm(-2), end: hm(2) });
const laterDay = () => ({ ...today(), weekday: (day(-2) + 3) % 7 });
const notYet = () => ({ weekday: day(5), start: hm(5), end: hm(7) });
const openSchedule = async (days: Days, o = org) => {
  await call(...saving(days, true, o));
  await pool.query("UPDATE public.shift_schedules SET updated_at='2020-01-01' WHERE organization_id=$1", [o]);
};
const oldEnd = () => Date.parse(`${iso(NOW + 2 * HOUR).slice(0, 16)}:00Z`);
const sessions = (u: string) => rows(
  "SELECT schedule_end_cap cap, public.shift_boundary(organization_id,user_id,started_at) ends FROM public.work_sessions WHERE user_id=$1", [u]);

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
}, 120_000);
afterAll(() => server?.stop());
beforeEach(async () => {
  if (!hasPostgres) return;
  org = await addOrg();
  [mgr, co] = [await user("manager"), await user("manager")];
});

/** The ways someone becomes able to clock in. `before` runs ahead of the save. */
const ARRIVALS = {
  "added to the team": { before: async () => account(), arrive: (u: string) => join(u) },
  "approved after a join request": {
    before: async () => { const u = await account(); await join(u, "member", "pending"); return u; },
    arrive: (u: string) => approve(u),
  },
  "a manager of another team assigned here": {
    before: async () => { const u = await account("manager"); await join(u, "manager", "approved", await addOrg()); return u; },
    arrive: (u: string) => join(u, "manager"),
  },
};

suite.each(Object.entries(ARRIVALS))("%s while the schedule is saved", (_name, { before, arrive }) => {
  it("save first: the clock-in waits and is judged by the new hours", async () => {
    await openSchedule([today(), laterDay()]);
    const u = await before();
    const save = await hold(...saving([laterDay()]));
    await arrive(u);
    const clocking = call(...clockIn(u));
    const waited = await waits(clocking);
    await save.commit();
    expect(await clocking).toMatchObject({ ok: false, code: "day_off" });
    expect(waited).toBe(true);
    expect(await sessions(u)).toEqual([]);
  });

  it("clock-in first: the save waits and keeps the shift's end", async () => {
    await openSchedule([today(), laterDay()]);
    const u = await before();
    await arrive(u);
    const end = oldEnd();
    const clocked = await hold(...clockIn(u));
    const save = call(...saving([laterDay()]));
    const waited = await waits(save);
    await clocked.commit();
    expect([clocked.result.ok, (await save).ok, waited]).toEqual([true, true, true]);
    const [s] = await sessions(u);
    expect(s.cap).not.toBeNull();
    expect((s.ends as Date).getTime()).toBeLessThanOrEqual(end);
  });
});

suite("a newcomer and an approval", () => {
  it("longer hours waiting for approval stay closed to them until it commits", async () => {
    await openSchedule([notYet()]);
    const id = (await call(...saving([today()]))).requestId!;
    const u = await account();
    await join(u);
    expect((await call(...clockIn(u))).ok).toBe(false);
    const decision = await hold(...approving(id));
    const clocking = call(...clockIn(u));
    const waited = await waits(clocking);
    await decision.commit();
    expect([(await clocking).ok, waited]).toEqual([true, true]);
  });

  it("turning the schedule off: a newcomer clocking in during the approval gets no end", async () => {
    await openSchedule([today()]);
    const id = (await call(...saving([today()], false))).requestId!;
    const u = await account();
    const decision = await hold(...approving(id));
    await join(u);
    const clocking = call(...clockIn(u));
    await waits(clocking);
    await decision.commit();
    expect((await clocking).ok).toBe(true);
    expect((await sessions(u))[0].ends).toBeNull();
  });

  it("an approval landing in the middle of a clock-in does not skip the schedule", async () => {
    await openSchedule([notYet()]);
    const u = await account();
    await join(u, "member", "pending");
    await pool.query("ALTER FUNCTION public.attendance_command_core(text,uuid,uuid,uuid,text,uuid,text) RENAME TO core_real");
    await pool.query(`CREATE FUNCTION public.attendance_command_core(p_operation text, p_organization_id uuid, p_session_id uuid,
        p_idempotency_key uuid, p_source text, p_project_id uuid, p_notes text) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock(4242);
        RETURN public.core_real(p_operation, p_organization_id, p_session_id, p_idempotency_key, p_source, p_project_id, p_notes);
      END $$`);
    const gate = await pool.connect();
    try {
      await gate.query("SELECT pg_advisory_lock(4242)");
      const clocking = call(...clockIn(u));
      // It is either held at the inner command, or was refused before reaching it.
      await waits(clocking);
      await approve(u);
      await gate.query("SELECT pg_advisory_unlock(4242)");
      expect(await clocking).toEqual({ ok: false, code: "forbidden" });
      expect(await sessions(u)).toEqual([]);
      // Audited without naming the workspace as the caller's.
      expect(await rows("SELECT organization_id, outcome, detail ->> 'claimed_organization_id' claimed FROM public.attendance_audit WHERE user_id=$1", [u]))
        .toEqual([{ organization_id: null, outcome: "rejected", claimed: org }]);
    } finally {
      gate.release();
      await pool.query("DROP FUNCTION public.attendance_command_core(text,uuid,uuid,uuid,text,uuid,text)");
      await pool.query("ALTER FUNCTION public.core_real(text,uuid,uuid,uuid,text,uuid,text) RENAME TO attendance_command_core");
    }
  });
});

suite("repeated concurrent runs", () => {
  it("join, clock in and save all at once: never a shift without the old end", async () => {
    let clockedIn = 0;
    for (let i = 0; i < 60; i++) {
      await pool.query("DELETE FROM public.work_sessions WHERE organization_id=$1", [org]);
      await pool.query("DELETE FROM public.shift_schedules WHERE organization_id=$1", [org]);
      await openSchedule([today(), laterDay()]);
      const u = await account();
      const end = oldEnd();
      // A different head start each round, to land the join in every part of the save:
      // positive delays the join, negative delays the save.
      const skew = [-100, -8, -4, -2, -1, 0, 1, 2, 4, 8, 16, 100][i % 12];
      const later = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
      const [saved, result] = await Promise.all([
        later(-skew).then(() => call(...saving([laterDay()]))),
        later(skew).then(() => join(u)).then(() => call(...clockIn(u))),
        pool.query("SELECT public.attendance_close_due_shifts()"),
      ]);
      expect(saved.ok).toBe(true);
      const open = await sessions(u);
      if (result.ok) {
        clockedIn++;
        expect((open[0].ends as Date).getTime(), `round ${i}`).toBeLessThanOrEqual(end);
      } else expect([result.code, open.length]).toEqual(["day_off", 0]);
    }
    // Both orders really happened.
    expect(clockedIn).toBeGreaterThan(0);
    expect(clockedIn).toBeLessThan(60);
  }, 90_000);

  it("managers of two teams saving, clocking in and being ended at once never deadlock", async () => {
    const second = await addOrg();
    await join(mgr, "manager", "approved", second);
    await join(co, "manager", "approved", second);
    for (let i = 0; i < 30; i++) {
      await pool.query("DELETE FROM public.work_sessions WHERE organization_id = ANY($1)", [[org, second]]);
      await pool.query("DELETE FROM public.shift_schedules WHERE organization_id = ANY($1)", [[org, second]]);
      await openSchedule([today()]);
      await openSchedule([today()], second);
      // A deadlock would reject one of these.
      await Promise.all([
        call(...saving([{ ...today(), end: hm(1) }])),
        call(...saving([{ ...today(), end: hm(1) }], true, second)),
        call(...clockIn(co, second)),
        call(...clockIn(mgr, org)),
        call(co, "public.attendance_current($1)", [org]),
        pool.query("SELECT public.attendance_close_due_shifts()"),
      ]);
    }
  }, 90_000);
});
