import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

// Daylight saving (00033), clock-in racing a schedule change, and rollback order.
const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;

let server: TestServer;
let pool: Pool;
let org: string, mgr: string, co: string, emp: string;

type Json = Record<string, unknown> & { ok?: boolean; code?: string; pending?: boolean; requestId?: string };
type Days = { weekday: number; start: string; end: string }[];
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const hm = (h: number) => iso(Date.now() + h * HOUR).slice(11, 16);
const day = (h: number) => new Date(Date.now() + h * HOUR).getUTCDay();
const file = (dir: string, f: string) => path.join(__dirname, "../../../supabase", dir, f);

async function addUser(o: string, role = "member") {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role=$2::public.user_role, approval_status='approved', is_pending_signup=false WHERE id=$1", [id, role]);
  await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,'approved')", [o, id, role]);
  return id;
}
const rows = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
const call = async (uid: string, sql: string, params: unknown[]) =>
  (await asUser<{ r: Json }>(pool, uid, `SELECT ${sql} r`, params))[0].r;
const SAVE = "public.shift_schedule_save($1,$2,$3,$4::jsonb)";
const saveArgs = (days: Days, tz = "UTC", enabled = true) => [org, enabled, tz, JSON.stringify(days)];
const save = (uid: string, days: Days, tz = "UTC", enabled = true) => call(uid, SAVE, saveArgs(days, tz, enabled));
const DECIDE = "public.shift_schedule_decide($1,'approved')";
const CLOCK_IN = "public.attendance_command('clock_in',$1,NULL,NULL,'dashboard')";
const settle = () => pool.query("UPDATE public.shift_schedules SET updated_at='2020-01-01' WHERE organization_id=$1", [org]);
const sessions = () => rows(
  "SELECT id, status, started_at, ended_at, schedule_end_cap cap, public.shift_boundary(organization_id,user_id,started_at) ends FROM public.work_sessions WHERE user_id=$1", [emp]);

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
}, 120_000);
afterAll(() => server?.stop());
beforeEach(async () => {
  if (!hasPostgres) return;
  org = randomUUID();
  await pool.query("INSERT INTO public.organizations (id,name,slug) VALUES ($1,'T',$2)", [org, `s-${org}`]);
  [mgr, co, emp] = [await addUser(org, "manager"), await addUser(org, "manager"), await addUser(org)];
});

suite("daylight saving (00033)", () => {
  it.each([
    // zone, local time, the instant it means
    ["America/New_York", "2026-03-08 02:30", "2026-03-08T07:00:00.000Z"], // skipped: the jump
    ["America/New_York", "2026-11-01 01:30", "2026-11-01T05:30:00.000Z"], // twice: the first
    ["America/New_York", "2026-07-01 09:00", "2026-07-01T13:00:00.000Z"],
    ["Europe/London", "2026-03-29 01:30", "2026-03-29T01:00:00.000Z"],
    ["Europe/London", "2026-10-25 01:30", "2026-10-25T00:30:00.000Z"],
    ["Europe/Dublin", "2026-03-29 01:30", "2026-03-29T01:00:00.000Z"], // negative DST
    ["Australia/Lord_Howe", "2026-10-04 02:15", "2026-10-03T15:30:00.000Z"], // half an hour
    ["America/Santiago", "2026-09-06 00:30", "2026-09-06T04:00:00.000Z"], // at midnight
  ])("%s %s", async (zone, local, instant) => {
    const [{ t }] = await rows("SELECT public.shift_local_instant($1::timestamp,$2) t", [local, zone]);
    expect((t as Date).toISOString()).toBe(instant);
  });

  it("is always the first moment the clock reaches the time, around every change", async () => {
    const wrong = await rows(`
      WITH changes(zone, d) AS (VALUES
        ('America/New_York','2026-03-08'::date),('America/New_York','2026-11-01'),
        ('Europe/London','2026-03-29'),('Europe/London','2026-10-25'),
        ('Europe/Dublin','2026-03-29'),('Europe/Dublin','2026-10-25'),
        ('Australia/Lord_Howe','2026-04-05'),('Australia/Lord_Howe','2026-10-04'),
        ('Pacific/Auckland','2026-04-05'),('Pacific/Auckland','2026-09-27'),
        ('America/Santiago','2026-04-05'),('America/Santiago','2026-09-06'),
        ('America/Havana','2026-03-08'),('America/Havana','2026-11-01'),
        ('Asia/Kolkata','2026-03-08')),
      wall AS (SELECT zone, l FROM changes, generate_series(d - interval '2 hours', d + interval '5 hours', interval '15 minutes') l)
      SELECT zone, l FROM wall
      WHERE public.shift_local_instant(l, zone) IS DISTINCT FROM
        (SELECT min(m) FROM generate_series((l AT TIME ZONE 'UTC') - interval '16 hours',
                                            (l AT TIME ZONE 'UTC') + interval '16 hours', interval '1 minute') m
         WHERE m AT TIME ZONE zone >= l)`);
    expect(wrong).toEqual([]);
  }, 60_000);

  it.each([
    // weekday, start, end, shift started, expected end (all in New York)
    ["spring, overnight into the skipped hour", 6, "22:00", "02:30", "2026-03-08T03:00:00Z", "2026-03-08T07:00:00.000Z"],
    ["spring, ending after the jump", 6, "22:00", "04:00", "2026-03-08T03:00:00Z", "2026-03-08T08:00:00.000Z"],
    ["spring, a shift entirely in the skipped hour", 0, "02:10", "02:50", "2026-03-08T06:30:00Z", "2026-03-08T07:00:00.000Z"],
    ["autumn, ending in the repeated hour", 0, "00:00", "01:30", "2026-11-01T04:00:00Z", "2026-11-01T05:30:00.000Z"],
    ["autumn, overnight past the repeated hour (9 real hours)", 6, "22:00", "06:00", "2026-11-01T02:00:00Z", "2026-11-01T11:00:00.000Z"],
  ])("%s: closed and paid to the right minute", async (_name, weekday, start, end, started, expected) => {
    await save(mgr, [{ weekday, start, end }], "America/New_York");
    await settle();
    await pool.query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'active',$3)", [org, emp, started]);
    await pool.query("SELECT public.attendance_close_due_shifts($1)", [org]);
    const [s] = await sessions();
    expect((s.ended_at as Date).toISOString()).toBe(expected);
    const [{ d }] = await rows("SELECT duration_seconds d FROM public.time_entries WHERE session_id=$1", [s.id]);
    expect(d).toBe((Date.parse(expected) - Date.parse(started)) / 1000);
  });

  it("does not reopen clock-in during the second 01:00 hour", async () => {
    await save(mgr, [{ weekday: 0, start: "00:00", end: "01:30" }], "America/New_York");
    const allowed = async (at: string) => (await rows("SELECT public.shift_allows_clock_in($1,$2,$3) a", [org, emp, at]))[0].a;
    expect([await allowed("2026-11-01T05:15:00Z"), await allowed("2026-11-01T06:15:00Z")]).toEqual([true, false]);
  });
});

/** A command run in its own transaction that stays open until `commit`. */
async function hold(uid: string, sql: string, params: unknown[]) {
  const client: PoolClient = await pool.connect();
  await client.query("BEGIN");
  await client.query("SET LOCAL ROLE authenticated");
  await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [uid]);
  const result = (await client.query(`SELECT ${sql} r`, params)).rows[0].r as Json;
  return { result, commit: async () => { await client.query("COMMIT"); client.release(); } };
}
/** Runs `second` while `first` is uncommitted, proves it waits, then lets both finish. */
async function race(first: [string, string, unknown[]], second: [string, string, unknown[]]) {
  const held = await hold(...first);
  let done = false;
  const other = call(...second).finally(() => { done = true; });
  await expect.poll(async () => (await rows("SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted"))[0].n).toBeGreaterThan(0);
  expect(done).toBe(false);
  await held.commit();
  return [held.result, await other] as const;
}

suite("clock-in racing a schedule change", () => {
  const today = () => ({ weekday: day(-2), start: hm(-2), end: hm(2) });
  const laterDay = () => ({ ...today(), weekday: (day(-2) + 3) % 7 });
  /** Starts five hours from now, so clocking in is refused. */
  const notYet = () => ({ weekday: day(5), start: hm(5), end: hm(7) });
  const openSchedule = async (days: Days) => { await save(mgr, days); await settle(); };
  const oldEnd = () => Date.parse(`${iso(Date.now() + 2 * HOUR).slice(0, 16)}:00Z`);

  const CHANGES = {
    "turning it off (approved)": async () => {
      await openSchedule([today(), laterDay()]);
      const id = (await save(mgr, [today()], "UTC", false)).requestId!;
      return { change: [co, DECIDE, [id]] as [string, string, unknown[]], refusal: null };
    },
    "removing today": async () => {
      await openSchedule([today(), laterDay()]);
      return { change: [mgr, SAVE, saveArgs([laterDay()])] as [string, string, unknown[]], refusal: "day_off" };
    },
    "an earlier end": async () => {
      await openSchedule([today()]);
      return { change: [mgr, SAVE, saveArgs([{ ...today(), end: hm(-1) }])] as [string, string, unknown[]], refusal: "outside_shift" };
    },
  };

  it.each(Object.keys(CHANGES) as (keyof typeof CHANGES)[])("clock-in first, then %s", async (name) => {
    const { change } = await CHANGES[name]();
    const end = oldEnd();
    const [clockedIn, changed] = await race([emp, CLOCK_IN, [org]], change);
    expect([clockedIn.ok, changed.ok]).toEqual([true, true]);
    const [s] = await sessions();
    if (name === "turning it off (approved)") expect([s.ends, s.cap]).toEqual([null, null]);
    else {
      // The change saw the new shift and never moved its end later.
      expect(s.cap).not.toBeNull();
      expect((s.ends as Date).getTime()).toBeLessThanOrEqual(end);
    }
  });

  it.each(Object.keys(CHANGES) as (keyof typeof CHANGES)[])("%s first, then clock-in", async (name) => {
    const { change, refusal } = await CHANGES[name]();
    const [changed, clockedIn] = await race(change, [emp, CLOCK_IN, [org]]);
    expect(changed.ok).toBe(true);
    // Judged by the new schedule, not the one in force when the request arrived.
    if (refusal) {
      expect(clockedIn).toMatchObject({ ok: false, code: refusal });
      expect(await sessions()).toEqual([]);
    } else {
      expect(clockedIn.ok).toBe(true);
      expect((await sessions())[0].ends).toBeNull();
    }
  });

  it("longer hours: refused while waiting and until the approval has committed", async () => {
    await openSchedule([notYet()]);
    const id = (await save(mgr, [today()])).requestId!;
    expect((await call(emp, CLOCK_IN, [org])).code).toMatch(/outside_shift|day_off/);
    // Clock-in first: judged by the old hours, and the approval waits for it.
    const [refused, approved] = await race([emp, CLOCK_IN, [org]], [co, DECIDE, [id]]);
    expect([refused.ok, approved.ok]).toEqual([false, true]);
    expect(await sessions()).toEqual([]);
  });

  it("longer hours: a clock-in waiting on the approval gets the new hours", async () => {
    await openSchedule([notYet()]);
    const id = (await save(mgr, [today()])).requestId!;
    const [approved, clockedIn] = await race([co, DECIDE, [id]], [emp, CLOCK_IN, [org]]);
    expect([approved.ok, clockedIn.ok]).toEqual([true, true]);
    expect((await sessions())[0].ends).not.toBeNull();
  });

  it("many unforced races, with the clock-out job running too: no deadlock, never a later end", async () => {
    for (let i = 0; i < 15; i++) {
      await pool.query("DELETE FROM public.work_sessions WHERE organization_id=$1", [org]);
      await pool.query("DELETE FROM public.shift_schedules WHERE organization_id=$1", [org]);
      await openSchedule([today(), laterDay()]);
      const end = oldEnd();
      const [clockedIn] = await Promise.all([
        call(emp, CLOCK_IN, [org]), save(mgr, [laterDay()]), pool.query("SELECT public.attendance_close_due_shifts()"),
      ]);
      const open = await sessions();
      if (clockedIn.ok) expect((open[0].ends as Date).getTime()).toBeLessThanOrEqual(end);
      else expect([clockedIn.code, open.length]).toEqual(["day_off", 0]);
    }
  }, 60_000);
});

suite("migration order", () => {
  it("rollbacks refuse the wrong order, and the right order leaves attendance working", async () => {
    await server.createDatabase("order");
    const run = (dir: string, f: string) => server.applyFile("order", file(dir, f));
    const down = (f: string) => run("rollbacks", f);
    await expect(down("00033_dst_local_times.down.sql")).rejects.toThrow("00034 rollback first");
    await expect(down("00032_schedule_change_approval.down.sql")).rejects.toThrow("00033 rollback first");
    await expect(down("00030_extra_shifts.down.sql")).rejects.toThrow("00033 and 00032 rollbacks first");
    await expect(down("00028_team_management.down.sql")).rejects.toThrow("00030 rollback first");
    await expect(down("00027_shift_schedules.down.sql")).rejects.toThrow("00033 to 00028 first");
    await expect(run("migrations", "00027_shift_schedules.sql")).rejects.toThrow("00032 is applied");
    await expect(run("migrations", "00030_extra_shifts.sql")).rejects.toThrow("00032 is applied");

    const order = ["00034_schedule_join_race", "00033_dst_local_times", "00032_schedule_change_approval", "00031_cron_history_cleanup", "00030_extra_shifts",
      "00029_shift_scheduler_cron", "00028_team_management", "00027_shift_schedules", "00026_latest_activity_ticks"];
    for (const f of order) await down(`${f}.down.sql`);
    const db = server.pool("order");
    expect((await db.query("SELECT public.attendance_ready() r")).rows[0].r).toBe(true);
    // Every remaining function still has what it calls: clock in and out.
    const [o, u] = [randomUUID(), randomUUID()];
    await db.query("INSERT INTO auth.users (id,email) VALUES ($1,'o@t.io')", [u]);
    await db.query("INSERT INTO public.organizations (id,name,slug) VALUES ($1,'T','order')", [o]);
    await db.query("UPDATE public.profiles SET role='member', approval_status='approved', is_pending_signup=false WHERE id=$1", [u]);
    await db.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','approved')", [o, u]);
    for (const op of ["clock_in", "break_start", "break_end", "clock_out"]) {
      const [r] = await asUser<{ r: Json }>(db, u, "SELECT public.attendance_command($1,$2,NULL,NULL,'dashboard') r", [op, o]);
      expect(r.r.ok, op).toBe(true);
    }
    for (const f of [...order].reverse()) await run("migrations", `${f}.sql`);
    expect((await db.query("SELECT public.attendance_ready() r")).rows[0].r).toBe(true);
  }, 90_000);
});
