import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

// Real PostgreSQL: schedules, automatic clock-out, extensions (00027) and the
// manager tools built on them (00028).
const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;
const rollback = (n: string) => path.join(__dirname, "../../../supabase/rollbacks", n);

let server: TestServer;
let pool: Pool;
let org: string, other: string, mgr: string, otherMgr: string;

type Json = Record<string, unknown> & { ok?: boolean; code?: string };
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const hm = (ms: number) => iso(ms).slice(11, 16); // UTC wall clock

async function addOrg() {
  const id = randomUUID();
  await pool.query("INSERT INTO public.organizations (id,name,slug) VALUES ($1,'T',$2)", [id, `s-${id}`]);
  return id;
}
async function addUser(o: string, role = "member", approved = true) {
  const id = randomUUID();
  const status = approved ? "approved" : "pending";
  await pool.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role=$2::public.user_role, approval_status=$3::public.approval_status, is_pending_signup=false, full_name='Pat Person' WHERE id=$1", [id, role, status]);
  await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4::public.approval_status)", [o, id, role, status]);
  return id;
}
const call = async (uid: string | null, sql: string, params: unknown[], role?: "anon" | "service_role") =>
  (await asUser<{ r: Json }>(pool, uid, `SELECT ${sql} r`, params, role))[0].r;
const save = (uid: string, o: string, days: unknown, tz = "UTC", enabled = true) =>
  call(uid, "public.shift_schedule_save($1,$2,$3,$4::jsonb)", [o, enabled, tz, JSON.stringify(days)]);
const cmd = (uid: string, o: string, op: string, session: string | null = null, key: string | null = null) =>
  call(uid, "public.attendance_command($1,$2,$3,$4,'dashboard')", [op, o, session, key]) as Promise<Json & {
    outcome?: string; attendance: { state: string; session: null | { sessionId: string; endsAt: string | null; stale: boolean }; autoClosed?: { sessionId: string } | null };
    completed?: { durationSeconds: number; endedAt: string } }>;
const current = (uid: string, o: string) => call(uid, "public.attendance_current($1)", [o]);
const closeDue = async () => (await pool.query("SELECT public.attendance_close_due_shifts() r")).rows[0].r as { closed: number; failed: number };
const rows = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
/** A team's first schedule again: a later save that adds hours would wait for approval (00032). */
const forgetSchedule = (o: string) => pool.query("DELETE FROM public.shift_schedules WHERE organization_id=$1", [o]);
const everyDay = (start: string, end: string) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start, end }));

/** Puts the schedule in the past, as if it had been saved long before the shift. */
const settle = (o: string) => pool.query("UPDATE public.shift_schedules SET updated_at = now() - interval '30 days' WHERE organization_id=$1", [o]);
async function openShift(o: string, u: string, startedAt: string, status = "active") {
  const id = randomUUID();
  await pool.query("INSERT INTO public.work_sessions (id,organization_id,user_id,status,started_at) VALUES ($1,$2,$3,$4::public.session_status,$5)", [id, o, u, status, startedAt]);
  return id;
}
const breakEvent = (o: string, u: string, s: string, type: string, at: string) =>
  pool.query("INSERT INTO public.activity_events (organization_id,user_id,session_id,event_type,recorded_at) VALUES ($1,$2,$3,$4,$5)", [o, u, s, type, at]);
const boundary = async (o: string, u: string, started: string) =>
  (await rows("SELECT public.shift_boundary($1,$2,$3) b", [o, u, started]))[0].b as Date | null;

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
  other = await addOrg();
  mgr = await addUser(org, "manager");
  otherMgr = await addUser(other, "manager");
});

suite("saving a schedule", () => {
  it("stores it per team, reads back for members of that team only, and is audited", async () => {
    const emp = await addUser(org);
    const outsider = await addUser(other);
    expect(await save(mgr, org, [{ weekday: 1, start: "09:00", end: "17:00" }, { weekday: 5, start: "10:00", end: "15:30" }], "Europe/London")).toEqual({ ok: true });
    const read = (u: string) => asUser(pool, u, "SELECT timezone FROM public.shift_schedules WHERE organization_id=$1", [org]);
    expect(await read(emp)).toEqual([{ timezone: "Europe/London" }]);
    expect(await read(outsider)).toEqual([]);
    expect(await read(otherMgr)).toEqual([]);
    expect(await asUser(pool, outsider, "SELECT * FROM public.shift_schedule_days WHERE organization_id=$1", [org])).toEqual([]);
    expect(await rows("SELECT actor_id, operation FROM public.attendance_audit WHERE organization_id=$1", [org])).toEqual([{ actor_id: mgr, operation: "schedule_save" }]);
  });

  it("is refused for members, pending managers, other managers and signed-out callers", async () => {
    const emp = await addUser(org);
    const pending = await addUser(org, "manager", false);
    for (const u of [emp, pending, otherMgr]) expect(await save(u, org, everyDay("09:00", "17:00"))).toEqual({ ok: false, code: "forbidden" });
    await expect(call(null, "public.shift_schedule_save($1,true,'UTC','[]'::jsonb)", [org], "anon")).rejects.toMatchObject({ code: "42501" });
    for (const u of [emp, mgr]) {
      await expect(asUser(pool, u, "INSERT INTO public.shift_schedules (organization_id,enabled,timezone) VALUES ($1,true,'UTC')", [org])).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "UPDATE public.shift_extensions SET ends_at=now()")).rejects.toMatchObject({ code: "42501" });
    }
    expect(await rows("SELECT 1 FROM public.shift_schedules WHERE organization_id=$1", [org])).toEqual([]);
  });

  it("rejects bad timezones and days", async () => {
    expect((await save(mgr, org, everyDay("09:00", "17:00"), "Mars/Base")).code).toBe("invalid_timezone");
    for (const days of [[], {}, [{ weekday: 7, start: "09:00", end: "17:00" }], [{ weekday: 1, start: "9", end: "17:00" }], [{ weekday: 1, start: "09:00", end: "09:00" }], [1], [{ weekday: 1, start: "09:00", end: "17:00" }, { weekday: 1, start: "10:00", end: "18:00" }]]) {
      expect((await save(mgr, org, days)).code, JSON.stringify(days)).toBe("invalid_days");
    }
    expect(await save(mgr, org, [], "UTC", false)).toEqual({ ok: true });
  });

  it("no client can run the closing functions", async () => {
    const emp = await addUser(org);
    for (const sql of ["public.attendance_close_due_shifts()", "public.attendance_close_user_if_due(gen_random_uuid())", "public.attendance_close_session(gen_random_uuid(),now(),gen_random_uuid(),'manager','x','x','{}')", "public.attendance_command_core('clock_in',gen_random_uuid())"]) {
      for (const u of [emp, mgr]) await expect(call(u, sql, []), sql).rejects.toMatchObject({ code: "42501" });
      await expect(call(null, sql, [], "anon"), sql).rejects.toMatchObject({ code: "42501" });
    }
  });
});

suite("when a shift ends (shift_boundary)", () => {
  const at = async (days: unknown, tz: string, started: string) => {
    const emp = await addUser(org);
    await forgetSchedule(org);
    await save(mgr, org, days, tz);
    await pool.query("UPDATE public.shift_schedules SET updated_at='2020-01-01' WHERE organization_id=$1", [org]);
    return (await boundary(org, emp, started))?.toISOString() ?? null;
  };
  it("same end for an early, on-time or late start; different hours per weekday", async () => {
    const days = [{ weekday: 1, start: "09:00", end: "17:00" }, { weekday: 2, start: "12:00", end: "20:00" }];
    // 2026-03-02 is a Monday.
    for (const start of ["08:30", "09:00", "16:59"]) expect(await at(days, "UTC", `2026-03-02T${start}:00Z`)).toBe("2026-03-02T17:00:00.000Z");
    expect(await at(days, "UTC", "2026-03-03T12:00:00Z")).toBe("2026-03-03T20:00:00.000Z");
  });
  it("overnight shifts end the next morning, also when started after midnight", async () => {
    const days = [{ weekday: 1, start: "22:00", end: "06:00" }];
    expect(await at(days, "UTC", "2026-03-02T22:05:00Z")).toBe("2026-03-03T06:00:00.000Z");
    expect(await at(days, "UTC", "2026-03-03T01:00:00Z")).toBe("2026-03-03T06:00:00.000Z");
    expect(await at(days, "UTC", "2026-03-03T06:30:00Z")).toBe("2026-03-10T06:00:00.000Z"); // after it: next week's
    expect(await at([{ weekday: 2, start: "00:30", end: "08:00" }], "UTC", "2026-03-02T23:00:00Z")).toBe("2026-03-03T08:00:00.000Z");
  });
  it("uses the team's timezone, across a date line and both clock changes", async () => {
    // Monday 09:00-17:00 in Auckland starts on Sunday in UTC.
    expect(await at([{ weekday: 1, start: "09:00", end: "17:00" }], "Pacific/Auckland", "2026-03-01T20:30:00Z")).toBe("2026-03-02T04:00:00.000Z");
    const days = everyDay("09:00", "17:00");
    expect(await at(days, "America/New_York", "2026-03-07T15:00:00Z")).toBe("2026-03-07T22:00:00.000Z"); // before
    expect(await at(days, "America/New_York", "2026-03-08T14:00:00Z")).toBe("2026-03-08T21:00:00.000Z"); // clocks went forward
    expect(await at(days, "America/New_York", "2026-11-01T15:00:00Z")).toBe("2026-11-01T22:00:00.000Z"); // clocks went back
    // Overnight across the spring change: 22:00-06:00 lasts seven real hours.
    expect(await at(everyDay("22:00", "06:00"), "America/New_York", "2026-03-08T03:00:00Z")).toBe("2026-03-08T10:00:00.000Z");
  });
  it("a shift started outside every scheduled one ends with the next scheduled shift", async () => {
    const week = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "09:00", end: "17:00" }));
    expect(await at(week, "UTC", "2026-03-01T23:00:00Z")).toBe("2026-03-02T17:00:00.000Z"); // Sunday night
    expect(await at(week, "UTC", "2026-03-07T10:00:00Z")).toBe("2026-03-09T17:00:00.000Z"); // Saturday
    expect(await at(week, "UTC", "2026-03-06T17:30:00Z")).toBe("2026-03-09T17:00:00.000Z"); // Friday, after the end
    const monday = [{ weekday: 1, start: "09:00", end: "17:00" }];
    expect(await at(monday, "UTC", "2026-03-02T17:00:00Z")).toBe("2026-03-09T17:00:00.000Z");
  });
  it("with a schedule turned on, every start in a week has an end", async () => {
    const emp = await addUser(org);
    for (const days of [[{ weekday: 3, start: "09:00", end: "17:00" }], [{ weekday: 6, start: "22:00", end: "06:00" }]]) {
      await save(mgr, org, days, "America/New_York");
      const [{ n }] = await rows(`SELECT count(*)::int n FROM generate_series(timestamptz '2026-03-04', '2026-03-18', '1 hour') t
        WHERE public.shift_boundary($1,$2,t) IS NULL OR public.shift_boundary($1,$2,t) <= t`, [org, emp]);
      expect(n).toBe(0);
    }
  });
  it("is null for a disabled schedule or none", async () => {
    const emp = await addUser(org);
    expect(await boundary(org, emp, iso(Date.now()))).toBeNull();
    await save(mgr, org, everyDay("09:00", "17:00"), "UTC", false);
    expect(await boundary(org, emp, iso(Date.now()))).toBeNull();
  });
});

/** A schedule whose shift ended `minutesAgo` minutes ago, and began 8 hours before that. */
async function endedSchedule(minutesAgo = 60) {
  const end = Math.floor((Date.now() - minutesAgo * 60_000) / 60_000) * 60_000;
  await forgetSchedule(org);
  await save(mgr, org, everyDay(hm(end - 8 * HOUR), hm(end)));
  await settle(org);
  return end;
}

/** Today and its neighbours have no shift; the only one is three days away. */
const dayOff = (o = org, m = mgr) =>
  save(m, o, [{ weekday: (new Date().getUTCDay() + 3) % 7, start: "09:00", end: "17:00" }]);

suite("automatic clock-out", () => {
  it("closes an active shift at the scheduled end, whenever the job runs, once", async () => {
    const emp = await addUser(org);
    const end = await endedSchedule(60);
    const s = await openShift(org, emp, iso(end - 4 * HOUR)); // started four hours late
    await breakEvent(org, emp, s, "break_start", iso(end - 3 * HOUR));
    await breakEvent(org, emp, s, "break_end", iso(end - 2.5 * HOUR));
    const runs = await Promise.all([closeDue(), closeDue(), closeDue()]);
    expect(runs.reduce((n, r) => n + r.closed, 0)).toBe(1);
    expect((await closeDue()).closed).toBe(0);
    const [ws] = await rows("SELECT status, ended_at, end_reason FROM public.work_sessions WHERE id=$1", [s]);
    expect({ ...ws, ended_at: ws.ended_at.getTime() }).toEqual({ status: "completed", ended_at: end, end_reason: "schedule" });
    const te = await rows("SELECT duration_seconds, entry_type, approval_status, ended_at FROM public.time_entries WHERE session_id=$1", [s]);
    expect(te).toHaveLength(1);
    expect(te[0]).toMatchObject({ duration_seconds: 3.5 * 3600, entry_type: "automatic", approval_status: "pending" });
    const audit = await rows("SELECT actor_id, source, outcome, detail FROM public.attendance_audit WHERE session_id=$1", [s]);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_id: "00000000-0000-0000-0000-000000000000", source: "system", outcome: "applied" });
  });

  it("closes a shift on break: the break ends with the shift and is not paid", async () => {
    const emp = await addUser(org);
    const end = await endedSchedule(10);
    const s = await openShift(org, emp, iso(end - 3 * HOUR), "paused");
    await breakEvent(org, emp, s, "break_start", iso(end - HOUR));
    expect((await closeDue()).closed).toBe(1);
    expect((await rows("SELECT duration_seconds d FROM public.time_entries WHERE session_id=$1", [s]))[0].d).toBe(2 * 3600);
    const ev = await rows("SELECT event_type, recorded_at FROM public.activity_events WHERE session_id=$1 ORDER BY recorded_at", [s]);
    expect(ev.map((e) => e.event_type)).toEqual(["break_start", "break_end"]);
    expect(ev[1].recorded_at.getTime()).toBe(end);
  });

  it("a break begun after the end (a late job) costs nothing", async () => {
    const emp = await addUser(org);
    const end = await endedSchedule(10);
    const s = await openShift(org, emp, iso(end - 2 * HOUR), "paused");
    await breakEvent(org, emp, s, "break_start", iso(end + 2 * 60_000));
    await closeDue();
    expect((await rows("SELECT duration_seconds d FROM public.time_entries WHERE session_id=$1", [s]))[0].d).toBe(2 * 3600);
  });

  it("handles several teams and members, and leaves running and unscheduled shifts alone", async () => {
    const [a, b, free] = [await addUser(org), await addUser(org), await addUser(other)];
    const end = await endedSchedule(30);
    await openShift(org, a, iso(end - HOUR));
    await openShift(org, b, iso(end - 2 * HOUR));
    const untouched = await openShift(other, free, iso(Date.now() - 40 * HOUR)); // no schedule: old behaviour, no 12-hour rule
    expect((await closeDue()).closed).toBe(2);
    expect((await rows("SELECT status FROM public.work_sessions WHERE id=$1", [untouched]))[0].status).toBe("active");
    expect(((await current(free, other)).attendance as { session: { stale: boolean } }).session.stale).toBe(true);
  });

  it("one failing shift is recorded once, does not stop the others, and is retried", async () => {
    const [bad, good] = [await addUser(org), await addUser(org)];
    const end = await endedSchedule(30);
    const s = await openShift(org, bad, iso(end - HOUR));
    await openShift(org, good, iso(end - HOUR));
    await pool.query(`CREATE OR REPLACE FUNCTION public.t_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id='${bad}' THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER t_fail BEFORE INSERT ON public.time_entries FOR EACH ROW EXECUTE FUNCTION public.t_fail()`);
    try {
      expect(await closeDue()).toMatchObject({ closed: 1, failed: 1 });
      expect(await closeDue()).toMatchObject({ closed: 0, failed: 1 });
      expect(await rows("SELECT outcome FROM public.attendance_audit WHERE session_id=$1", [s])).toEqual([{ outcome: "rejected" }]);
      const ex = await asUser<{ kind: string; session_id: string }>(pool, mgr, "SELECT kind, session_id FROM public.attendance_exceptions($1)", [org]);
      expect(ex).toEqual([{ kind: "close_failed", session_id: s }]);
    } finally {
      await pool.query("DROP TRIGGER t_fail ON public.time_entries");
    }
    expect((await closeDue()).closed).toBe(1);
    expect((await rows("SELECT ended_at FROM public.work_sessions WHERE id=$1", [s]))[0].ended_at.getTime()).toBe(end);
  });

  it("works without the job: the member's own next request ends the shift first", async () => {
    const emp = await addUser(org);
    const end = await endedSchedule(20);
    const s = await openShift(org, emp, iso(end - HOUR));
    const state = (await current(emp, org)).attendance as { state: string; autoClosed: { sessionId: string; endedAt: string } };
    expect(state.state).toBe("clocked_out");
    expect(state.autoClosed.sessionId).toBe(s);
    expect(Date.parse(state.autoClosed.endedAt)).toBe(end);
    // A late clock-out for that shift reports the scheduled result, not a new one.
    const out = await cmd(emp, org, "clock_out", s);
    expect(out).toMatchObject({ ok: true, outcome: "noop", completed: { durationSeconds: 3600 } });
  });

  it("nobody can pause, resume or restart past the end, but a retried clock-in keeps its answer", async () => {
    const emp = await addUser(org);
    const now = Date.now();
    await save(mgr, org, everyDay(hm(now - HOUR), hm(now + HOUR)));
    const key = randomUUID();
    const first = await cmd(emp, org, "clock_in", null, key);
    expect(first).toMatchObject({ ok: true, outcome: "applied" });
    expect(first.attendance.session!.endsAt).toBeTruthy();
    const end = await endedSchedule(20);
    await pool.query("UPDATE public.work_sessions SET started_at=$2 WHERE user_id=$1", [emp, iso(end - HOUR)]);
    expect(await cmd(emp, org, "break_start")).toMatchObject({ ok: false, code: "no_open_session" });
    expect(await cmd(emp, org, "clock_in", null, randomUUID())).toMatchObject({ ok: false, code: "outside_shift", attendance: { state: "clocked_out" } });
    expect(await cmd(emp, org, "clock_in", null, key)).toMatchObject({ ok: true, replayed: true });
    expect(await rows("SELECT count(*)::int n FROM public.work_sessions WHERE user_id=$1", [emp])).toEqual([{ n: 1 }]);
  });

  it("a shift already open when the schedule is turned on gets an end, and the manager sees it", async () => {
    const emp = await addUser(org);
    await openShift(org, emp, iso(Date.now() - HOUR));
    await dayOff();
    const state = (await current(emp, org)).attendance as { session: { endsAt: string } };
    expect(Date.parse(state.session.endsAt)).toBeGreaterThan(Date.now() + 2 * 24 * HOUR);
    expect(await asUser(pool, mgr, "SELECT kind FROM public.attendance_exceptions($1)", [org])).toEqual([{ kind: "no_shift_today" }]);
  });

  it("ends a forgotten day-off shift with the next scheduled one, marked for the manager to check", async () => {
    const emp = await addUser(org);
    const end = Math.floor((Date.now() - 30 * 60_000) / 60_000) * 60_000;
    await save(mgr, org, [{ weekday: new Date(end - 4 * HOUR).getUTCDay(), start: hm(end - 4 * HOUR), end: hm(end) }]);
    await settle(org);
    const s = await openShift(org, emp, iso(end - 40 * HOUR));
    expect((await closeDue()).closed).toBe(1);
    const te = await rows("SELECT ended_at, flag_reason FROM public.time_entries WHERE session_id=$1", [s]);
    expect(te).toEqual([{ ended_at: new Date(end), flag_reason: "long_shift" }]);
    expect(await asUser(pool, mgr, "SELECT kind, session_id FROM public.attendance_exceptions($1)", [org])).toEqual([{ kind: "long_shift", session_id: s }]);
  });

  it("the job and the member clocking out at the same moment leave one time entry", async () => {
    const end = await endedSchedule(20);
    const people = await Promise.all(Array.from({ length: 8 }, () => addUser(org)));
    const ids = await Promise.all(people.map((u) => openShift(org, u, iso(end - HOUR))));
    await Promise.all([closeDue(), ...people.map((u, i) => cmd(u, org, "clock_out", ids[i])), ...people.map((u) => current(u, org)), closeDue()]);
    expect(await rows("SELECT count(*)::int n, count(DISTINCT session_id)::int s, min(duration_seconds) lo, max(duration_seconds) hi FROM public.time_entries WHERE organization_id=$1", [org])).toEqual([{ n: 8, s: 8, lo: 3600, hi: 3600 }]);
    expect(await rows("SELECT count(*)::int n FROM public.attendance_audit WHERE organization_id=$1 AND operation='scheduled_clock_out'", [org])).toEqual([{ n: 8 }]);
  });

  it("a team whose saved schedule breaks, or a member who is locked, does not stop the other teams", async () => {
    const [broken, stuck, good] = [await addUser(other), await addUser(org), await addUser(org)];
    const end = await endedSchedule(30);
    await save(otherMgr, other, everyDay("09:00", "17:00"));
    await openShift(other, broken, iso(end - HOUR));
    await openShift(org, stuck, iso(end - HOUR));
    await openShift(org, good, iso(end - HOUR));
    // A zone name PostgreSQL no longer knows after an upgrade.
    await pool.query("UPDATE public.shift_schedules SET timezone='Gone/Zone' WHERE organization_id=$1", [other]);
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))", [stuck]);
      expect(await closeDue()).toMatchObject({ closed: 1, failed: 2 });
      await holder.query("COMMIT");
      expect(await closeDue()).toMatchObject({ closed: 1, failed: 1 });
    } finally {
      holder.release();
      await pool.query("DELETE FROM public.shift_schedules WHERE organization_id=$1", [other]);
    }
  }, 30_000);

  it("changing the hours never takes back time already worked", async () => {
    const emp = await addUser(org);
    const now = Date.now();
    await save(mgr, org, everyDay(hm(now - 5 * HOUR), hm(now + HOUR)));
    const s = await openShift(org, emp, iso(now - 4 * HOUR));
    await save(mgr, org, everyDay(hm(now - 5 * HOUR), hm(now - 3 * HOUR)));
    await closeDue();
    const [{ ended_at }] = await rows("SELECT ended_at FROM public.work_sessions WHERE id=$1", [s]);
    expect(Math.abs(ended_at.getTime() - Date.now())).toBeLessThan(20_000);
  });
});

suite("extensions", () => {
  const grant = (by: string, u: string, endsAt: number, reason: string | null = "Release night", o = org) =>
    call(by, "public.shift_extension_grant($1,$2,$3,$4)", [o, u, iso(endsAt), reason]);

  it("a manager extends one member's shift; it then ends at the new time", async () => {
    const [emp, peer] = [await addUser(org), await addUser(org)];
    const now = Date.now();
    await save(mgr, org, everyDay(hm(now - 2 * HOUR), hm(now + HOUR)));
    await settle(org);
    const s = await openShift(org, emp, iso(now - HOUR));
    const until = now + 3 * HOUR;
    const res = await grant(mgr, emp, until);
    expect(res.ok).toBe(true);
    expect((await boundary(org, emp, iso(now - HOUR)))!.getTime()).toBe(until);
    expect((await boundary(org, peer, iso(now - HOUR)))!.getTime()).toBeLessThan(until);
    expect(await grant(mgr, emp, until + HOUR)).toMatchObject({ ok: false, code: "extension_exists" });
    expect(await call(mgr, "public.shift_extension_cancel($1)", [res.extensionId])).toMatchObject({ ok: true, outcome: "applied" });
    expect((await boundary(org, emp, iso(now - HOUR)))!.getTime()).toBeLessThan(until);
    expect((await rows("SELECT status FROM public.work_sessions WHERE id=$1", [s]))[0].status).toBe("active");
    expect((await rows("SELECT operation, outcome FROM public.attendance_audit WHERE user_id=$1 AND actor_id=$2 ORDER BY id", [emp, mgr])).map((r) => `${r.operation}:${r.outcome}`))
      .toEqual(["extension_grant:applied", "extension_grant:rejected", "extension_cancel:applied"]);
  });

  it("needs a manager of that team, another person, a reason, a schedule and a sensible time", async () => {
    const emp = await addUser(org);
    const later = Date.now() + 3 * HOUR;
    expect((await grant(mgr, emp, later)).code).toBe("no_schedule");
    await save(mgr, org, everyDay(hm(Date.now() - HOUR), hm(Date.now() + HOUR)));
    expect((await grant(emp, emp, later)).code).toBe("forbidden");
    expect((await grant(otherMgr, emp, later)).code).toBe("forbidden");
    expect((await grant(otherMgr, emp, later, "Release night", other)).code).toBe("forbidden");
    expect((await grant(mgr, mgr, later)).code).toBe("own_entry");
    expect((await grant(mgr, emp, later, "  x ")).code).toBe("reason_required");
    expect((await grant(mgr, emp, Date.now() - 1000)).code).toBe("invalid_time");
    expect((await grant(mgr, emp, Date.now() + 25 * HOUR)).code).toBe("invalid_time");
    await openShift(org, emp, iso(Date.now() - 60_000));
    expect((await grant(mgr, emp, Date.now() + HOUR / 2)).code).toBe("not_later");
    const ok = await grant(mgr, emp, later);
    expect((await call(otherMgr, "public.shift_extension_cancel($1)", [ok.extensionId])).code).toBe("forbidden");
    expect((await call(emp, "public.shift_extension_cancel($1)", [ok.extensionId])).code).toBe("forbidden");
    expect(await asUser(pool, otherMgr, "SELECT id FROM public.shift_extensions WHERE organization_id=$1", [org])).toEqual([]);
    expect(await asUser(pool, emp, "SELECT id FROM public.shift_extensions", [])).toHaveLength(1);
  });

  it("lets a member clock in again after the end, until the extension ends", async () => {
    const emp = await addUser(org);
    await endedSchedule(30);
    expect((await cmd(emp, org, "clock_in")).code).toBe("outside_shift");
    const until = Date.now() + HOUR;
    await grant(mgr, emp, until);
    const res = await cmd(emp, org, "clock_in");
    expect(res.ok).toBe(true);
    expect(Date.parse(res.attendance.session!.endsAt!)).toBe(until);
  });
});

suite("extra shifts on days off (00030)", () => {
  const approve = (by: string, u: string, from: number, to: number, reason: string | null = "Stock count", o = org) =>
    call(by, "public.shift_extra_approve($1,$2,$3,$4,$5)", [o, u, iso(from), iso(to), reason]);
  const cancel = (by: string, id: unknown) => call(by, "public.shift_extension_cancel($1)", [id]);

  it("refuses clocking in on a day off, records it, and leaves teams without a schedule alone", async () => {
    const [emp, free, off] = [await addUser(org), await addUser(other), await addUser(await addOrg())];
    await dayOff();
    for (const key of [null, randomUUID()]) {
      expect(await cmd(emp, org, "clock_in", null, key)).toMatchObject({ ok: false, code: "day_off", attendance: { state: "clocked_out" } });
    }
    expect(await rows("SELECT 1 FROM public.work_sessions WHERE user_id=$1", [emp])).toEqual([]);
    expect(await rows("SELECT DISTINCT operation, outcome, detail FROM public.attendance_audit WHERE user_id=$1", [emp]))
      .toEqual([{ operation: "clock_in", outcome: "rejected", detail: { code: "day_off" } }]);
    // No schedule at all, and one that is turned off.
    expect(await cmd(free, other, "clock_in")).toMatchObject({ ok: true, attendance: { session: { endsAt: null } } });
    const [{ organization_id }] = await rows("SELECT organization_id FROM public.organization_members WHERE user_id=$1", [off]);
    await save(await addUser(organization_id, "manager"), organization_id, everyDay("09:00", "17:00"), "UTC", false);
    expect(await cmd(off, organization_id, "clock_in")).toMatchObject({ ok: true, attendance: { session: { endsAt: null } } });
  });

  it("with an approval the member works until its end: one entry, right hours, who/when/why recorded", async () => {
    const [emp, peer] = [await addUser(org), await addUser(org)];
    await dayOff();
    const now = Date.now();
    const res = await approve(mgr, emp, now - HOUR, now + 2 * HOUR);
    expect(res.ok).toBe(true);
    const [a] = await rows("SELECT actor_id, user_id, source, outcome, detail, created_at FROM public.attendance_audit WHERE operation='extra_shift_approve' AND organization_id=$1", [org]);
    expect(a).toMatchObject({ actor_id: mgr, user_id: emp, source: "manager", outcome: "applied", detail: { reason: "Stock count", extensionId: res.extensionId } });
    expect(Math.abs(a.created_at.getTime() - now)).toBeLessThan(20_000);

    expect((await cmd(peer, org, "clock_in")).code).toBe("day_off"); // for one person only
    const started = await cmd(emp, org, "clock_in");
    expect(Date.parse(started.attendance.session!.endsAt!)).toBe(now + 2 * HOUR);
    expect(await asUser(pool, mgr, "SELECT kind FROM public.attendance_exceptions($1)", [org])).toEqual([]);

    // Three hours pass. Nobody contacts the server; the job ends it.
    await pool.query("UPDATE public.shift_extensions SET starts_at=starts_at - interval '3 hours', ends_at=ends_at - interval '3 hours', created_at=created_at - interval '5 hours' WHERE user_id=$1", [emp]);
    await pool.query("UPDATE public.work_sessions SET started_at=started_at - interval '3 hours' WHERE user_id=$1", [emp]);
    expect((await closeDue()).closed).toBe(1);
    expect((await closeDue()).closed).toBe(0);
    const te = await rows("SELECT duration_seconds d, ended_at, entry_type, approval_status, flag_reason FROM public.time_entries WHERE user_id=$1", [emp]);
    expect(te).toHaveLength(1);
    expect(te[0]).toMatchObject({ ended_at: new Date(now - HOUR), entry_type: "automatic", approval_status: "pending", flag_reason: null });
    expect(Math.abs(te[0].d - 2 * 3600)).toBeLessThan(20);
    const total = await asUser<{ s: number }>(pool, mgr, "SELECT sum(seconds)::int s FROM public.team_daily_hours($1,(now() - interval '1 day')::date,now()::date)", [org]);
    expect(total[0].s).toBe(te[0].d);
    expect((await cmd(emp, org, "clock_in")).code).toBe("day_off"); // the approval is used up
  });

  it("needs a manager of that team, another person, a reason, a schedule and a sensible, free time", async () => {
    const emp = await addUser(org);
    const [from, to] = [Date.now() + HOUR, Date.now() + 5 * HOUR];
    expect((await approve(mgr, emp, from, to)).code).toBe("no_schedule");
    await dayOff();
    for (const [by, o] of [[emp, org], [otherMgr, org], [otherMgr, other], [await addUser(org, "manager", false), org]]) {
      expect((await approve(by, emp, from, to, "Stock count", o)).code).toBe("forbidden");
    }
    await expect(call(null, "public.shift_extra_approve($1,$2,now(),now(),'Stock count')", [org, emp], "anon")).rejects.toMatchObject({ code: "42501" });
    expect((await approve(mgr, mgr, from, to)).code).toBe("own_entry");
    for (const reason of [null, "", "  no "]) expect((await approve(mgr, emp, from, to, reason)).code).toBe("reason_required");
    for (const [a, b] of [[to, from], [from, from], [from, from + 25 * HOUR], [from - 9 * HOUR, Date.now() - 1000], [from + 32 * 24 * HOUR, to + 32 * 24 * HOUR]]) {
      expect((await approve(mgr, emp, a, b)).code).toBe("invalid_time");
    }
    const [{ s }] = await rows("SELECT min(starts_at) s FROM public.shift_occurrences($1, now())", [org]);
    expect((await approve(mgr, emp, s.getTime() - HOUR, s.getTime() + HOUR)).code).toBe("shift_planned");
    expect((await rows("SELECT 1 FROM public.shift_extensions WHERE organization_id=$1", [org]))).toEqual([]);

    const [one, two] = await Promise.all([approve(mgr, emp, from, to), approve(mgr, emp, from, to)]);
    expect([one.code ?? "ok", two.code ?? "ok"].sort()).toEqual(["extra_shift_exists", "ok"]);
    expect((await approve(mgr, emp, to, to + HOUR)).ok).toBe(true); // the next one may follow on
    const id = one.extensionId ?? two.extensionId;
    for (const by of [otherMgr, emp]) expect((await cancel(by, id)).code).toBe("forbidden");
    expect(await asUser(pool, otherMgr, "SELECT id FROM public.shift_extensions WHERE organization_id=$1", [org])).toEqual([]);
    await expect(asUser(pool, emp, "UPDATE public.shift_extensions SET ends_at=now()")).rejects.toMatchObject({ code: "42501" });
  });

  it("opens two hours before its start, not earlier", async () => {
    const [early, soon] = [await addUser(org), await addUser(org)];
    await dayOff();
    const now = Date.now();
    await approve(mgr, early, now + 3 * HOUR, now + 6 * HOUR);
    await approve(mgr, soon, now + 1.5 * HOUR, now + 6 * HOUR);
    expect((await cmd(early, org, "clock_in")).code).toBe("day_off");
    const res = await cmd(soon, org, "clock_in");
    expect(Date.parse(res.attendance.session!.endsAt!)).toBe(now + 6 * HOUR);
  });

  it("cancelling stops the clock-in, and ends one being worked with its hours", async () => {
    const [emp, later] = [await addUser(org), await addUser(org)];
    await dayOff();
    const now = Date.now();
    const unused = await approve(mgr, later, now, now + HOUR);
    expect(await cancel(mgr, unused.extensionId)).toMatchObject({ ok: true, outcome: "applied" });
    expect(await cancel(mgr, unused.extensionId)).toMatchObject({ ok: true, outcome: "noop" });
    expect((await cmd(later, org, "clock_in")).code).toBe("day_off");

    const used = await approve(mgr, emp, now - 2 * HOUR, now + 2 * HOUR);
    const s = await openShift(org, emp, iso(now - HOUR));
    await cancel(mgr, used.extensionId);
    expect((await closeDue()).closed).toBe(1);
    expect(Math.abs((await rows("SELECT duration_seconds d FROM public.time_entries WHERE session_id=$1", [s]))[0].d - 3600)).toBeLessThan(20);
    expect((await rows("SELECT count(*)::int n FROM public.attendance_audit WHERE operation='extra_shift_cancel' AND actor_id=$1", [mgr]))[0].n).toBe(2);
  });

  it("does not move the end of a scheduled shift, and two in a row stay two", async () => {
    const emp = await addUser(org);
    await save(mgr, org, [{ weekday: 1, start: "09:00", end: "17:00" }, { weekday: 5, start: "22:00", end: "06:00" }]);
    await pool.query("UPDATE public.shift_schedules SET updated_at='2020-01-01' WHERE organization_id=$1", [org]);
    const add = (from: string, to: string) => pool.query("INSERT INTO public.shift_extensions (organization_id,user_id,starts_at,ends_at,reason,created_by,created_at) VALUES ($1,$2,$3,$4,'Stock count',$5,'2026-01-01')", [org, emp, from, to, mgr]);
    const end = async (started: string) => (await boundary(org, emp, started))?.toISOString();
    await add("2026-03-02T18:00Z", "2026-03-02T22:00Z"); // Monday evening
    expect(await end("2026-03-02T09:00Z")).toBe("2026-03-02T17:00:00.000Z");
    expect(await end("2026-03-02T16:30Z")).toBe("2026-03-02T17:00:00.000Z"); // late, within two hours of the extra one
    expect(await end("2026-03-02T17:10Z")).toBe("2026-03-02T22:00:00.000Z");
    await add("2026-03-07T10:00Z", "2026-03-07T12:00Z"); // Saturday, after Friday's night shift
    await add("2026-03-07T13:00Z", "2026-03-07T17:00Z");
    expect(await end("2026-03-06T22:00Z")).toBe("2026-03-07T06:00:00.000Z");
    expect(await end("2026-03-07T08:30Z")).toBe("2026-03-07T12:00:00.000Z");
    expect(await end("2026-03-07T11:30Z")).toBe("2026-03-07T12:00:00.000Z");
    expect(await end("2026-03-07T12:05Z")).toBe("2026-03-07T17:00:00.000Z");
    await add("2026-03-07T22:00Z", "2026-03-08T06:00Z"); // overnight extra shift
    expect(await end("2026-03-08T01:00Z")).toBe("2026-03-08T06:00:00.000Z");
  });

  it("removing the member cancels it", async () => {
    const emp = await addUser(org);
    await dayOff();
    await approve(mgr, emp, Date.now() + HOUR, Date.now() + 2 * HOUR);
    await call(mgr, "public.manager_remove_member($1,$2,'Left the company')", [org, emp]);
    expect(await rows("SELECT 1 FROM public.shift_extensions WHERE user_id=$1 AND revoked_at IS NULL", [emp])).toEqual([]);
  });
});

suite("a manager's own attendance", () => {
  const hoursToday = async (by: string) =>
    asUser<{ user_id: string; s: number }>(pool, by, "SELECT user_id, sum(seconds)::int s FROM public.team_daily_hours($1,(now() - interval '1 day')::date,now()::date) GROUP BY 1", [org]);

  it("follows the same schedule rules and counts in the team's hours like a member's", async () => {
    const second = await addUser(org, "manager");
    await dayOff();
    expect((await cmd(mgr, org, "clock_in")).code).toBe("day_off");
    const approval = (by: string) => call(by, "public.shift_extra_approve($1,$2,now() - interval '1 hour',now() + interval '1 hour','Stock count')", [org, mgr]);
    expect((await approval(mgr)).code).toBe("own_entry");
    expect((await approval(second)).ok).toBe(true);
    expect((await cmd(mgr, org, "clock_in")).ok).toBe(true);
    expect((await cmd(mgr, org, "break_start")).attendance.state).toBe("on_break");
    expect((await cmd(mgr, org, "break_end")).attendance.state).toBe("clocked_in");
    const s = (await rows("SELECT id FROM public.work_sessions WHERE user_id=$1", [mgr]))[0].id;
    await pool.query("UPDATE public.work_sessions SET started_at = started_at - interval '30 minutes' WHERE id=$1", [s]);
    const out = await cmd(mgr, org, "clock_out", s);
    expect(out.completed!.durationSeconds).toBeGreaterThanOrEqual(1799);
    expect(await hoursToday(second)).toEqual([{ user_id: mgr, s: out.completed!.durationSeconds }]);
  });

  it("can't be changed by its owner, only by another manager", async () => {
    const second = await addUser(org, "manager");
    const open = await openShift(org, mgr, iso(Date.now() - HOUR));
    const close = (by: string) => call(by, "public.attendance_manager_close($1,NULL,'Forgot it')", [open]);
    expect((await close(mgr)).code).toBe("own_entry");
    const done = await cmd(mgr, org, "clock_out", open);
    const entry = (done.completed as unknown as { timeEntryId: string }).timeEntryId;
    const correct = (by: string) => call(by, "public.attendance_adjust_entry($1,60,'Fix hours')", [entry]);
    const decline = (by: string) => call(by, "public.attendance_review_entry($1,'rejected','No')", [entry]);
    expect((await correct(mgr)).code).toBe("own_entry");
    expect((await decline(mgr)).code).toBe("own_entry");
    const [{ id: manual }] = await rows("INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual','pending',now() - interval '2 hours',now() - interval '1 hour',3600) RETURNING id", [org, mgr]);
    expect((await call(mgr, "public.attendance_review_entry($1,'approved','')", [manual])).code).toBe("own_entry");
    await expect(asUser(pool, mgr, "UPDATE public.time_entries SET duration_seconds=1 WHERE id=$1", [entry])).rejects.toMatchObject({ code: "42501" });
    expect((await correct(second)).ok).toBe(true);
    expect(await rows("SELECT DISTINCT actor_id, outcome FROM public.attendance_audit WHERE operation='adjust_entry' AND time_entry_id=$1 ORDER BY outcome", [entry]))
      .toEqual([{ actor_id: second, outcome: "applied" }, { actor_id: mgr, outcome: "rejected" }]);
  });
});

suite("manager tools", () => {
  const close = (by: string, s: string, at: string | null, reason: string | null = "Forgot to clock out") =>
    call(by, "public.attendance_manager_close($1,$2,$3)", [s, at, reason]);

  it("closes a forgotten shift at the real time, with a reason, once", async () => {
    const emp = await addUser(org);
    const now = Date.now();
    const s = await openShift(org, emp, iso(now - 30 * HOUR));
    const at = iso(now - 22 * HOUR);
    expect((await close(emp, s, at)).code).toBe("forbidden");
    expect((await close(otherMgr, s, at)).code).toBe("forbidden");
    expect((await close(mgr, s, at, " ")).code).toBe("reason_required");
    expect((await close(mgr, s, iso(now - 31 * HOUR))).code).toBe("invalid_time");
    expect((await close(mgr, s, iso(now + HOUR))).code).toBe("invalid_time");
    expect(await close(mgr, s, at)).toMatchObject({ ok: true, outcome: "applied" });
    expect((await close(mgr, s, at)).code).toBe("no_open_session");
    expect((await rows("SELECT duration_seconds d FROM public.time_entries WHERE session_id=$1", [s]))).toEqual([{ d: 8 * 3600 }]);
    const [a] = await rows("SELECT actor_id, detail FROM public.attendance_audit WHERE session_id=$1 AND outcome='applied'", [s]);
    expect(a.actor_id).toBe(mgr);
    expect(a.detail.reason).toBe("Forgot to clock out");
    const own = await openShift(org, mgr, iso(now - HOUR));
    expect((await close(mgr, own, null)).code).toBe("own_entry");
  });

  it("closing cannot pay past the scheduled end", async () => {
    const emp = await addUser(org);
    const end = await endedSchedule(60);
    const s = await openShift(org, emp, iso(end - HOUR));
    await close(mgr, s, null);
    expect((await rows("SELECT ended_at FROM public.work_sessions WHERE id=$1", [s]))[0].ended_at.getTime()).toBe(end);
  });

  it("removes a member from one team only, ends the open shift and keeps every record", async () => {
    const emp = await addUser(org);
    await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','approved')", [other, emp]);
    const s = await openShift(org, emp, iso(Date.now() - HOUR));
    const remove = (by: string, o: string, u: string, reason = "Left the company") => call(by, "public.manager_remove_member($1,$2,$3)", [o, u, reason]);
    expect((await remove(otherMgr, org, emp)).code).toBe("forbidden");
    expect((await remove(emp, org, emp)).code).toBe("forbidden");
    expect((await remove(mgr, org, emp, "")).code).toBe("reason_required");
    expect((await remove(mgr, org, mgr)).code).toBe("forbidden"); // managers are not removed here
    expect(await remove(mgr, org, emp)).toEqual({ ok: true, closedShift: true });
    expect((await remove(mgr, org, emp)).code).toBe("forbidden");
    expect(await rows("SELECT organization_id FROM public.organization_members WHERE user_id=$1", [emp])).toEqual([{ organization_id: other }]);
    expect(await rows("SELECT approval_status::text s FROM public.profiles WHERE id=$1", [emp])).toEqual([{ s: "approved" }]);
    expect(await rows("SELECT status::text s FROM public.work_sessions WHERE id=$1", [s])).toEqual([{ s: "completed" }]);
    expect((await rows("SELECT duration_seconds d FROM public.time_entries WHERE session_id=$1", [s]))[0].d).toBeGreaterThanOrEqual(3599);
    const [a] = await rows("SELECT detail FROM public.attendance_audit WHERE operation='member_removed' AND user_id=$1", [emp]);
    expect(a.detail).toEqual({ reason: "Left the company", name: "Pat Person" });
    expect((await cmd(emp, org, "clock_in")).code).toBe("forbidden");
    expect(await asUser(pool, emp, "SELECT id FROM public.daily_reports WHERE organization_id=$1", [org])).toEqual([]);
  });

  it("exceptions, hours, usage and records answer only this team's managers", async () => {
    const emp = await addUser(org);
    await openShift(org, emp, iso(Date.now() - 20 * HOUR));
    await pool.query("INSERT INTO public.activity_events (organization_id,user_id,event_type,app_name,recorded_at) VALUES ($1,$2,'active_tick','GitHub',now()),($1,$2,'idle_tick','GitHub',now())", [org, emp]);
    const today = iso(Date.now()).slice(0, 10);
    const q: [string, unknown[]][] = [
      ["SELECT * FROM public.attendance_exceptions($1)", [org]],
      ["SELECT * FROM public.team_daily_hours($1,$2,$2)", [org, today]],
      ["SELECT * FROM public.team_app_usage($1,$2,$2)", [org, today]],
      ["SELECT * FROM public.member_work_records($1,$2,($3::date - 2),$3)", [org, emp, today]],
      ["SELECT * FROM public.team_hours_today($1) r WHERE r IS NOT NULL", [org]],
    ];
    for (const [sql, p] of q) {
      expect((await asUser(pool, mgr, sql, p)).length, sql).toBeGreaterThan(0);
      for (const u of [emp, otherMgr]) expect(await asUser(pool, u, sql, p), sql).toEqual([]);
      await expect(asUser(pool, null, sql, p, "anon"), sql).rejects.toMatchObject({ code: "42501" });
    }
    expect((await asUser(pool, mgr, q[0][0], q[0][1]))[0].kind).toBe("long_shift");
  });
});

suite("worked hours per day", () => {
  const NOW = "2026-05-06T15:00:00Z"; // Wednesday
  const hours = async (from: string, to = from, now = NOW) =>
    Object.fromEntries((await rows("SELECT day::text, sum(seconds)::int s FROM public.attendance_daily_hours($1,$2,$3,$4) GROUP BY 1 ORDER BY 1", [org, from, to, now])).map((r) => [r.day, r.s / 3600]));
  const finished = async (u: string, from: string, to: string, seconds: number, status = "pending", flag: string | null = null) => {
    const s = await openShift(org, u, from);
    await pool.query("UPDATE public.work_sessions SET status='completed', ended_at=$2 WHERE id=$1", [s, to]);
    await pool.query("INSERT INTO public.time_entries (organization_id,user_id,session_id,entry_type,approval_status,started_at,ended_at,duration_seconds,flag_reason) VALUES ($1,$2,$3,'automatic',$4::public.approval_status,$5,$6,$7,$8)", [org, u, s, status, from, to, seconds, flag]);
    return s;
  };
  const manual = (u: string, status: string, h: number, at = "2026-05-06T08:00:00Z") =>
    pool.query("INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual',$3::public.approval_status,$4,$4::timestamptz + make_interval(hours => $5::int),$5::int*3600)", [org, u, status, at, h]);

  it("no shift: nothing", async () => expect(await hours("2026-05-06")).toEqual({}));

  it("an active shift counts up to now without its breaks; a paused one stops at the break", async () => {
    const [a, b] = [await addUser(org), await addUser(org)];
    const s = await openShift(org, a, "2026-05-06T09:00:00Z");
    for (const [type, t] of [["break_start", "10:00"], ["break_end", "10:30"], ["break_start", "12:00"], ["break_end", "13:00"]]) await breakEvent(org, a, s, type, `2026-05-06T${t}:00Z`);
    expect(await hours("2026-05-06")).toEqual({ "2026-05-06": 4.5 });
    const p = await openShift(org, b, "2026-05-06T09:00:00Z", "paused");
    await breakEvent(org, b, p, "break_start", "2026-05-06T11:00:00Z");
    expect(await hours("2026-05-06")).toEqual({ "2026-05-06": 6.5 });
  });

  it("finished shifts use the recorded time once; declined ones and unapproved manual time do not count", async () => {
    const u = await addUser(org);
    await finished(u, "2026-05-06T06:00:00Z", "2026-05-06T09:00:00Z", 2 * 3600);
    await finished(u, "2026-05-06T10:00:00Z", "2026-05-06T11:00:00Z", 3600, "approved");
    await finished(u, "2026-05-06T11:00:00Z", "2026-05-06T12:00:00Z", 3600, "rejected");
    expect(await hours("2026-05-06")).toEqual({ "2026-05-06": 3 });
    await manual(u, "pending", 5);
    await manual(u, "rejected", 6);
    expect(await hours("2026-05-06")).toEqual({ "2026-05-06": 3 });
    await manual(u, "approved", 1);
    expect(await hours("2026-05-06")).toEqual({ "2026-05-06": 4 });
  });

  it("splits a shift at midnight, with its breaks, and shares a correction the same way", async () => {
    const u = await addUser(org);
    const s = await finished(u, "2026-05-05T22:00:00Z", "2026-05-06T04:00:00Z", 5 * 3600);
    await breakEvent(org, u, s, "break_start", "2026-05-05T23:30:00Z");
    await breakEvent(org, u, s, "break_end", "2026-05-06T00:30:00Z");
    expect(await hours("2026-05-05", "2026-05-06")).toEqual({ "2026-05-05": 1.5, "2026-05-06": 3.5 });
    expect(await hours("2026-05-06")).toEqual({ "2026-05-06": 3.5 });
    await pool.query("UPDATE public.time_entries SET duration_seconds=9000, flag_reason='adjusted' WHERE session_id=$1", [s]);
    expect(await hours("2026-05-05", "2026-05-06")).toEqual({ "2026-05-05": 0.75, "2026-05-06": 1.75 });
  });

  it("days are the team's own calendar days, also on a 23-hour day", async () => {
    const u = await addUser(org);
    await save(mgr, org, [], "America/New_York", false);
    await finished(u, "2026-05-06T02:00:00Z", "2026-05-06T03:00:00Z", 3600); // 22:00 on the 5th in New York
    expect(await hours("2026-05-05", "2026-05-06")).toEqual({ "2026-05-05": 1 });
    await finished(u, "2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z", 23 * 3600); // midnight to midnight, clocks forward
    expect(await hours("2026-03-07", "2026-03-09")).toEqual({ "2026-03-08": 23 });
  });

  it("corrections and voids through the existing functions change the totals", async () => {
    const u = await addUser(org);
    const s = await finished(u, "2026-05-06T06:00:00Z", "2026-05-06T09:00:00Z", 3 * 3600);
    const [{ id }] = await rows("SELECT id FROM public.time_entries WHERE session_id=$1", [s]);
    expect((await call(mgr, "public.attendance_adjust_entry($1,3600,'Left early that day')", [id])).ok).toBe(true);
    expect(await hours("2026-05-06")).toEqual({ "2026-05-06": 1 });
    expect((await call(otherMgr, "public.attendance_adjust_entry($1,60,'Not my team at all')", [id])).code).toBe("forbidden");
    expect((await call(mgr, "public.attendance_review_entry($1,'rejected','Test entry')", [id])).ok).toBe(true);
    expect(await hours("2026-05-06")).toEqual({});
  });
});

suite("rollbacks", () => {
  it("restore the earlier attendance functions and can be applied again", async () => {
    await server.createDatabase("undo");
    const migration = (f: string) => path.join(__dirname, "../../../supabase/migrations", f);
    const undo = server.pool("undo");
    const shape = async () => (await undo.query("SELECT p.oid::regprocedure::text f, pg_get_functiondef(p.oid) d, p.proacl::text a FROM pg_proc p WHERE pronamespace='public'::regnamespace AND prokind='f' ORDER BY 1")).rows;
    const latest = await shape();
    await server.createDatabase("before30", "00029_shift_scheduler_cron.sql");
    const before = (await server.pool("before30").query("SELECT p.oid::regprocedure::text f, pg_get_functiondef(p.oid) d, p.proacl::text a FROM pg_proc p WHERE pronamespace='public'::regnamespace AND prokind='f' ORDER BY 1")).rows;
    // An extra shift that is still to come when 00030 is undone.
    const [o, m] = [randomUUID(), randomUUID()];
    await undo.query("INSERT INTO auth.users (id,email) VALUES ($1,'x@t.io')", [m]);
    await undo.query("INSERT INTO public.organizations (id,name,slug) VALUES ($1,'T','undo')", [o]);
    await undo.query("INSERT INTO public.shift_extensions (organization_id,user_id,starts_at,ends_at,reason,created_by) VALUES ($1,$2,now() + interval '1 day',now() + interval '2 days','Stock count',$2)", [o, m]);
    for (const f of ["00036_access_hardening.down.sql", "00034_schedule_join_race.down.sql", "00033_dst_local_times.down.sql", "00032_schedule_change_approval.down.sql", "00031_cron_history_cleanup.down.sql", "00030_extra_shifts.down.sql"]) await server.applyFile("undo", rollback(f));
    expect(await shape()).toEqual(before); // word for word, grants included
    expect((await undo.query("SELECT revoked_at IS NOT NULL r, starts_at IS NOT NULL s FROM public.shift_extensions")).rows).toEqual([{ r: true, s: true }]);
    expect((await undo.query("SELECT operation, source FROM public.attendance_audit")).rows).toEqual([{ operation: "extra_shift_cancel", source: "system" }]);
    for (const f of ["00030_extra_shifts.sql", "00031_cron_history_cleanup.sql", "00030_extra_shifts.sql", "00032_schedule_change_approval.sql", "00033_dst_local_times.sql", "00034_schedule_join_race.sql", "00036_access_hardening.sql"]) await server.applyFile("undo", migration(f));
    expect(await shape()).toEqual(latest);
    for (const f of ["00036_access_hardening.down.sql", "00034_schedule_join_race.down.sql", "00033_dst_local_times.down.sql", "00032_schedule_change_approval.down.sql", "00031_cron_history_cleanup.down.sql", "00030_extra_shifts.down.sql"]) await server.applyFile("undo", rollback(f));
    for (const f of ["00029_shift_scheduler_cron.down.sql", "00028_team_management.down.sql", "00027_shift_schedules.down.sql"]) await server.applyFile("undo", rollback(f));
    const db = server.pool("undo");
    expect((await db.query("SELECT public.attendance_ready() r")).rows[0].r).toBe(true);
    await expect(server.applyFile("undo", migration("00030_extra_shifts.sql"))).rejects.toThrow("Apply 00027 and 00028 first");
    // Out of order, the job must not be created: it would fail every minute.
    await expect(server.applyFile("undo", path.join(__dirname, "../../../supabase/migrations/00029_shift_scheduler_cron.sql"))).rejects.toThrow("Apply 00027 first");
    expect((await db.query("SELECT has_function_privilege('authenticated','public.attendance_command(text,uuid,uuid,uuid,text,uuid,text)','execute') a, to_regprocedure('public.attendance_command_core(text,uuid,uuid,uuid,text,uuid,text)') b, prosrc ~ 'shift_boundary' c FROM pg_proc WHERE oid='public.attendance_state(uuid)'::regprocedure")).rows[0]).toEqual({ a: true, b: null, c: false });
    for (const f of ["00027_shift_schedules.sql", "00028_team_management.sql", "00027_shift_schedules.sql", "00030_extra_shifts.sql", "00032_schedule_change_approval.sql", "00033_dst_local_times.sql", "00034_schedule_join_race.sql"]) await server.applyFile("undo", path.join(__dirname, "../../../supabase/migrations", f));
    expect((await db.query("SELECT public.attendance_ready() r")).rows[0].r).toBe(true);
  }, 60_000);
});
