import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

// Migration 00032: a manager cannot give themselves hours through the schedule.
const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;

let server: TestServer;
let pool: Pool;
let org: string, other: string, mgr: string, co: string, emp: string, otherMgr: string, admin: string;

type Json = Record<string, unknown> & { ok?: boolean; code?: string; pending?: boolean; requestId?: string };
type Days = { weekday: number; start: string; end: string }[];
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

async function addOrg() {
  const id = randomUUID();
  await pool.query("INSERT INTO public.organizations (id,name,slug) VALUES ($1,'T',$2)", [id, `s-${id}`]);
  return id;
}
const join = (o: string, u: string, role: string) =>
  pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,'approved')", [o, u, role]);
async function addUser(o: string | null, role = "member") {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role=$2::public.user_role, approval_status='approved', is_pending_signup=false WHERE id=$1", [id, role]);
  if (o) await join(o, id, role);
  return id;
}
const rows = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
const call = async (uid: string | null, sql: string, params: unknown[], role?: "anon") =>
  (await asUser<{ r: Json }>(pool, uid, `SELECT ${sql} r`, params, role))[0].r;
const save = (uid: string, days: Days, tz = "UTC", enabled = true, o = org) =>
  call(uid, "public.shift_schedule_save($1,$2,$3,$4::jsonb)", [o, enabled, tz, JSON.stringify(days)]);
const decide = (uid: string | null, id: string, decision = "approved", role?: "anon") =>
  call(uid, "public.shift_schedule_decide($1,$2)", [id, decision], role);
const week = (start: string, end: string, weekdays = [0, 1, 2, 3, 4, 5, 6]): Days =>
  weekdays.map((weekday) => ({ weekday, start, end }));
const stored = async (o = org) => ({
  ...(await rows("SELECT enabled, timezone FROM public.shift_schedules WHERE organization_id=$1", [o]))[0],
  days: (await rows("SELECT weekday, to_char(start_time,'HH24:MI') AS start, to_char(end_time,'HH24:MI') AS end FROM public.shift_schedule_days WHERE organization_id=$1 ORDER BY weekday", [o])),
});
const status = async (id: string) => (await rows("SELECT status FROM public.shift_schedule_requests WHERE id=$1", [id]))[0].status;
/** Saved long ago, so the hours themselves decide when a shift ends. */
const settle = (o = org) => pool.query("UPDATE public.shift_schedules SET updated_at = now() - interval '30 days' WHERE organization_id=$1", [o]);
const openShift = async (u: string, startedAt: string, o = org) => {
  const id = randomUUID();
  await pool.query("INSERT INTO public.work_sessions (id,organization_id,user_id,status,started_at) VALUES ($1,$2,$3,'active',$4)", [id, o, u, startedAt]);
  return id;
};
const endOf = async (session: string) => {
  const [r] = await rows("SELECT public.shift_boundary(organization_id,user_id,started_at) b FROM public.work_sessions WHERE id=$1", [session]);
  return (r.b as Date | null)?.toISOString() ?? null;
};
/** UTC time of day, `h` hours from now, and the weekday of a moment. */
const hm = (h: number) => iso(Date.now() + h * HOUR).slice(11, 16);
const day = (h: number) => new Date(Date.now() + h * HOUR).getUTCDay();

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
}, 120_000);
afterAll(() => server?.stop());
beforeEach(async () => {
  if (!hasPostgres) return;
  [org, other] = [await addOrg(), await addOrg()];
  [mgr, co, emp] = [await addUser(org, "manager"), await addUser(org, "manager"), await addUser(org)];
  otherMgr = await addUser(other, "manager");
  admin = await addUser(null, "super_admin");
  await save(mgr, week("09:00", "17:00", [1, 2, 3, 4, 5]));
});

suite("which changes apply at once", () => {
  it.each([
    ["shorter hours", week("10:00", "16:00", [1, 2, 3, 4, 5])],
    ["fewer days", week("09:00", "17:00", [1, 2])],
    ["no change", week("09:00", "17:00", [1, 2, 3, 4, 5])],
  ])("%s", async (_name, days) => {
    expect(await save(mgr, days)).toEqual({ ok: true });
    expect((await stored()).days).toEqual(days);
  });

  it.each([
    ["a later end", week("09:00", "17:01", [1, 2, 3, 4, 5]), "UTC", true],
    ["an earlier start", week("08:59", "17:00", [1, 2, 3, 4, 5]), "UTC", true],
    ["moved hours", week("10:00", "18:00", [1, 2, 3, 4, 5]), "UTC", true],
    ["a new day", week("09:00", "17:00", [1, 2, 3, 4, 5, 6]), "UTC", true],
    ["an end over midnight", week("09:00", "01:00", [1]), "UTC", true],
    ["another time zone", week("09:00", "17:00", [1, 2, 3, 4, 5]), "Europe/London", true],
    ["turning it off", week("09:00", "17:00", [1, 2, 3, 4, 5]), "UTC", false],
  ])("%s waits, and nothing changes for anyone", async (_name, days, tz, enabled) => {
    const before = await stored();
    const res = await save(mgr, days, tz, enabled);
    expect(res).toMatchObject({ ok: true, pending: true });
    expect(await stored()).toEqual(before);
    expect(await status(res.requestId!)).toBe("pending");
  });

  it("compares overnight shifts by when they really end", async () => {
    await save(mgr, week("22:00", "06:00", [1]));
    const first = (await rows("SELECT id FROM public.shift_schedule_requests WHERE organization_id=$1", [org]))[0].id;
    await decide(co, first);
    expect(await save(mgr, week("23:00", "05:00", [1]))).toEqual({ ok: true });
    expect(await save(mgr, week("23:00", "23:30", [1]))).toEqual({ ok: true });
    expect(await save(mgr, week("23:00", "00:30", [1]))).toMatchObject({ pending: true });
  });

  it("turning a schedule on for the first time or again applies at once", async () => {
    expect(await save(otherMgr, week("00:00", "23:59"), "UTC", true, other)).toEqual({ ok: true });
    const off = await save(otherMgr, week("00:00", "23:59"), "UTC", false, other);
    await decide(admin, off.requestId!);
    expect((await stored(other)).enabled).toBe(false);
    expect(await save(otherMgr, week("09:00", "17:00"), "UTC", true, other)).toEqual({ ok: true });
  });

  it("a team without a schedule stays unrestricted", async () => {
    expect(await save(otherMgr, [], "UTC", false, other)).toEqual({ ok: true });
    const u = await addUser(other);
    expect((await call(u, "public.attendance_command('clock_in',$1,NULL,NULL,'dashboard')", [other])).ok).toBe(true);
  });
});

suite("who decides", () => {
  const request = async () => (await save(mgr, week("06:00", "22:00"))).requestId!;

  it.each([["another manager of the team", () => co], ["a super admin", () => admin]])("%s approves", async (_who, who) => {
    const id = await request();
    expect(await decide(who(), id)).toEqual({ ok: true, outcome: "applied" });
    expect(await stored()).toMatchObject({ days: week("06:00", "22:00") });
    expect(await status(id)).toBe("approved");
  });

  it("never the requester, whatever they call", async () => {
    const id = await request();
    for (const d of ["approved", "rejected"]) expect(await decide(mgr, id, d)).toEqual({ ok: false, code: "own_request" });
    // Saving again does not get round it either.
    expect(await save(mgr, week("06:00", "22:00"))).toEqual({ ok: false, code: "request_pending" });
    expect((await stored()).days).toEqual(week("09:00", "17:00", [1, 2, 3, 4, 5]));
    expect(await decide(mgr, id, "cancelled")).toMatchObject({ ok: true });
    expect(await status(id)).toBe("cancelled");
  });

  it("not members, managers of another team, or signed-out callers", async () => {
    const id = await request();
    for (const u of [emp, otherMgr]) expect(await decide(u, id)).toEqual({ ok: false, code: "forbidden" });
    expect(await decide(co, randomUUID())).toEqual({ ok: false, code: "forbidden" });
    expect(await decide(co, id, "cancelled")).toEqual({ ok: false, code: "forbidden" });
    await expect(decide(null, id, "approved", "anon")).rejects.toMatchObject({ code: "42501" });
    await expect(decide(co, id, "pending")).rejects.toMatchObject({ code: "22023" });
    expect(await status(id)).toBe("pending");
  });

  it("a manager of two teams decides only in the team they belong to", async () => {
    await join(other, co, "manager");
    await save(otherMgr, week("09:00", "17:00"), "UTC", true, other);
    const theirs = (await save(co, week("08:00", "18:00"), "UTC", true, other)).requestId!;
    const here = await request();
    expect(await decide(mgr, theirs)).toEqual({ ok: false, code: "forbidden" });
    expect(await decide(co, theirs)).toEqual({ ok: false, code: "own_request" });
    expect((await decide(co, here)).ok).toBe(true);
    expect((await decide(otherMgr, theirs)).ok).toBe(true);
  });

  it("nobody writes the tables or calls the internal functions directly", async () => {
    const id = await request();
    for (const u of [mgr, co, admin]) {
      await expect(asUser(pool, u, "UPDATE public.shift_schedule_requests SET status='approved' WHERE id=$1", [id])).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "UPDATE public.work_sessions SET schedule_end_cap=NULL")).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "UPDATE public.shift_schedules SET enabled=false")).rejects.toMatchObject({ code: "42501" });
      await expect(call(u, "public.shift_schedule_apply($1,false,'UTC','[]'::jsonb,$2,true)", [org, u])).rejects.toMatchObject({ code: "42501" });
      await expect(call(u, "public.shift_schedule_lock($1)", [org])).rejects.toMatchObject({ code: "42501" });
    }
    const see = async (u: string) => (await asUser(pool, u, "SELECT id FROM public.shift_schedule_requests WHERE id=$1", [id])).length;
    expect([await see(co), await see(admin), await see(emp), await see(otherMgr)]).toEqual([1, 1, 0, 0]);
  });

  it("a decided or outdated request cannot be approved", async () => {
    const rejected = await request();
    await decide(co, rejected, "rejected");
    expect(await decide(co, rejected)).toEqual({ ok: false, code: "request_closed" });

    // The hours were narrowed afterwards: the request lapses.
    const narrowed = await request();
    await save(co, week("10:00", "16:00", [1]));
    expect(await status(narrowed)).toBe("lapsed");
    expect(await decide(co, narrowed)).toEqual({ ok: false, code: "request_closed" });

    // Changed behind its back (no lapse written): refused at decision time.
    const changed = await request();
    await settle();
    expect(await decide(co, changed)).toEqual({ ok: false, code: "request_stale" });

    // The requester no longer manages the team.
    const gone = await request();
    await pool.query("DELETE FROM public.organization_members WHERE organization_id=$1 AND user_id=$2", [org, mgr]);
    expect(await decide(co, gone)).toEqual({ ok: false, code: "request_stale" });
    expect((await stored()).days).toEqual(week("10:00", "16:00", [1]));
  });

  it("two approvals at once apply it once", async () => {
    const id = await request();
    const answers = await Promise.all([decide(co, id), decide(admin, id)]);
    expect(answers.map((a) => a.ok).sort()).toEqual([false, true]);
  });

  it("keeps who asked, who decided and both schedules in the audit trail", async () => {
    const id = await request();
    await decide(mgr, id);
    await decide(co, id);
    const audit = await rows("SELECT operation, outcome, user_id, actor_id, detail FROM public.attendance_audit WHERE organization_id=$1 AND operation <> 'schedule_save' ORDER BY id", [org]);
    expect(audit.map((a) => [a.operation, a.outcome, a.user_id, a.actor_id])).toEqual([
      ["schedule_change_request", "applied", mgr, mgr],
      ["schedule_change_decide", "rejected", mgr, mgr],
      ["schedule_change_approve", "applied", mgr, co],
    ]);
    expect(audit[0].detail.old.days).toHaveLength(5);
    expect(audit[0].detail.new.days).toHaveLength(7);
    const [applied] = await rows("SELECT actor_id, detail FROM public.attendance_audit WHERE organization_id=$1 AND operation='schedule_save' ORDER BY id DESC LIMIT 1", [org]);
    expect(applied.actor_id).toBe(co);
    expect(applied.detail.old.days).toHaveLength(5);
  });
});

suite("open shifts", () => {
  /** A shift that began two hours ago and ends in two, on a schedule with a later day too. */
  async function running(who = emp) {
    const [start, end] = [hm(-2), hm(2)];
    await forget();
    const days = [{ weekday: day(-2), start, end }, { weekday: (day(-2) + 3) % 7, start, end }];
    await save(mgr, days);
    await settle();
    const session = await openShift(who, iso(Date.now() - 2 * HOUR));
    return { days, session, end: (await endOf(session))! };
  }
  const forget = () => pool.query("DELETE FROM public.shift_schedules WHERE organization_id=$1", [org]);

  it.each([["member", () => emp], ["manager", () => mgr]])("removing today's day leaves a %s's shift ending when it did", async (_who, who) => {
    const { days, session, end } = await running(who());
    expect(await save(mgr, [days[1]])).toEqual({ ok: true });
    expect(await endOf(session)).toBe(end);
    // And after a second narrowing.
    expect(await save(mgr, [{ ...days[1], end: hm(1) }])).toEqual({ ok: true });
    expect(await endOf(session)).toBe(end);
  });

  it("narrowing the start past a shift's own start does not move its end later", async () => {
    const { days, session, end } = await running();
    await save(mgr, [{ ...days[0], start: hm(1) }, days[1]]);
    expect(Date.parse((await endOf(session))!)).toBeLessThanOrEqual(Date.parse(end));
  });

  it("removing an overnight day cannot hand the shift to the next morning's one", async () => {
    await forget();
    // 2026-03-03 04:00 is inside Monday 22:00-06:00 and also early for Tuesday 05:00-12:00.
    await save(mgr, [{ weekday: 1, start: "22:00", end: "06:00" }, { weekday: 2, start: "05:00", end: "12:00" }]);
    const session = await openShift(emp, "2026-03-03T04:00:00Z");
    await pool.query("UPDATE public.shift_schedules SET updated_at='2020-01-01' WHERE organization_id=$1", [org]);
    expect(await endOf(session)).toBe("2026-03-03T06:00:00.000Z");
    // Narrowed directly: the job would close this long-past shift first, so call the writer.
    await pool.query("SELECT public.shift_schedule_apply($1,true,'UTC',$2::jsonb,$3,false)", [org, JSON.stringify([{ weekday: 2, start: "05:00", end: "12:00" }]), mgr]);
    expect(new Date((await endOf(session))!).getTime()).toBeLessThanOrEqual(Date.now());
    const [{ cap }] = await rows("SELECT schedule_end_cap cap FROM public.work_sessions WHERE id=$1", [session]);
    expect((cap as Date).toISOString()).toBe("2026-03-03T06:00:00.000Z");
  });

  it("keeps real clock times across a daylight saving change", async () => {
    await forget();
    const sunday = { weekday: 0, start: "00:00", end: "04:00" };
    await save(mgr, [sunday], "America/New_York");
    // 2026-03-08: New York skips 02:00 to 03:00, so 04:00 there is 08:00 UTC.
    const session = await openShift(emp, "2026-03-08T05:30:00Z");
    await pool.query("UPDATE public.shift_schedules SET updated_at='2020-01-01' WHERE organization_id=$1", [org]);
    expect(await endOf(session)).toBe("2026-03-08T08:00:00.000Z");
    await pool.query("SELECT public.shift_schedule_apply($1,true,'America/New_York',$2::jsonb,$3,false)", [org, JSON.stringify([{ weekday: 3, start: "09:00", end: "17:00" }]), mgr]);
    const [{ cap }] = await rows("SELECT schedule_end_cap cap FROM public.work_sessions WHERE id=$1", [session]);
    expect((cap as Date).toISOString()).toBe("2026-03-08T08:00:00.000Z");
  });

  it("a narrower end applies to the open shift at once", async () => {
    const { days, session, end } = await running();
    await save(mgr, [{ ...days[0], end: hm(1) }, days[1]]);
    expect(Date.parse((await endOf(session))!)).toBeLessThan(Date.parse(end));
  });

  it("a pending longer end changes nothing; approved, it lengthens that shift", async () => {
    const { days, session, end } = await running();
    const id = (await save(mgr, [{ ...days[0], end: hm(3) }, days[1]])).requestId!;
    expect(await endOf(session)).toBe(end);
    await decide(co, id);
    expect(Date.parse((await endOf(session))!)).toBeGreaterThan(Date.parse(end));
  });

  it("an approved change that drops today still keeps the old end", async () => {
    const { days, session, end } = await running();
    const id = (await save(mgr, [{ ...days[1], end: hm(3) }])).requestId!;
    await decide(co, id);
    expect(await endOf(session)).toBe(end);
  });

  it("approved extra time still extends a shift whose day was removed", async () => {
    const { days, session, end } = await running();
    await save(mgr, [days[1]]);
    const later = iso(Date.parse(end) + HOUR);
    expect((await call(co, "public.shift_extension_grant($1,$2,$3,'Stock count')", [org, emp, later])).ok).toBe(true);
    expect(await endOf(session)).toBe(later);
  });

  it("turning the schedule off, once approved, removes the end", async () => {
    const { days, session } = await running();
    await save(mgr, [days[1]]);
    const id = (await save(mgr, [days[1]], "UTC", false)).requestId!;
    await decide(admin, id);
    expect(await endOf(session)).toBeNull();
  });

  it("the day-off bypass: a manager cannot switch the schedule off and clock in", async () => {
    await forget();
    await save(mgr, week("09:00", "17:00", [(new Date().getUTCDay() + 3) % 7]));
    const clockIn = () => call(mgr, "public.attendance_command('clock_in',$1,NULL,NULL,'dashboard')", [org]);
    expect((await clockIn()).code).toBe("day_off");
    expect(await save(mgr, week("00:00", "23:59"), "UTC", false)).toMatchObject({ pending: true });
    expect((await clockIn()).code).toBe("day_off");
    expect(await save(mgr, week("00:00", "23:59"))).toEqual({ ok: false, code: "request_pending" });
  });
});

suite("00032 rollback", () => {
  it("lapses waiting requests, restores the earlier save, and applies again", async () => {
    const id = (await save(mgr, week("06:00", "22:00"))).requestId!;
    const file = (dir: string, f: string) => path.join(__dirname, "../../../supabase", dir, f);
    const undo = () => server.applyFile("app", file("rollbacks", "00032_schedule_change_approval.down.sql"));
    await expect(undo()).rejects.toThrow("Run the 00033 rollback first");
    for (const f of ["00034_schedule_join_race", "00033_dst_local_times"]) await server.applyFile("app", file("rollbacks", `${f}.down.sql`));
    // An open shift still held to an old end blocks the rollback.
    const held = await openShift(emp, iso(Date.now() - HOUR));
    await pool.query("UPDATE public.work_sessions SET schedule_end_cap = now() + interval '1 hour' WHERE id=$1", [held]);
    await expect(undo()).rejects.toThrow("Open shifts still depend on 00032");
    expect(await status(id)).toBe("pending");
    // (The other tests of this file left capped shifts behind too.)
    await pool.query("UPDATE public.work_sessions SET schedule_end_cap = NULL");
    await undo();
    expect(await status(id)).toBe("lapsed");
    expect(await save(mgr, week("06:00", "22:00"))).toEqual({ ok: true });
    for (const f of ["00032_schedule_change_approval.sql", "00033_dst_local_times.sql", "00034_schedule_join_race.sql"]) await server.applyFile("app", file("migrations", f));
    expect(await save(mgr, week("05:00", "22:00"))).toMatchObject({ pending: true });
  });
});
