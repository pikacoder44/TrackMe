import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;
const file = (p: string) => path.resolve(__dirname, "../../../supabase", p);
const MIGRATION = file("migrations/00036_access_hardening.sql");
const ROLLBACK = file("rollbacks/00036_access_hardening.down.sql");

let server: TestServer;
let pool: Pool;

async function newTeam() {
  const id = randomUUID();
  await pool.query("INSERT INTO public.organizations (id,name,slug,team_code) VALUES ($1,'T',$2,$3)", [id, `s-${id}`, `TRACK-${id.slice(0, 8)}`]);
  return id;
}
/** `account` differs from `membership` for a manager rejected after being assigned. */
async function addUser(org: string, role = "member", membership = "approved", account = membership) {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role=$2::public.user_role, approval_status=$3, is_pending_signup=false WHERE id=$1", [id, role, account]);
  await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4)", [org, id, role, membership]);
  return id;
}
const count = async (uid: string, sql: string, p: unknown[] = []) => (await asUser(pool, uid, sql, p)).length;
const addEntry = (uid: string, org: string, seconds: number) =>
  asUser(pool, uid, "INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual','pending',now()-interval '1 hour',now(),$3)", [org, uid, seconds]);
const setCode = (uid: string, org: string, code: string | null) =>
  asUser(pool, uid, "UPDATE public.organizations SET team_code=$2 WHERE id=$1 RETURNING id", [org, code]);

async function world() {
  const org = await newTeam();
  const manager = await addUser(org, "manager");
  const rejectedManager = await addUser(org, "manager", "approved", "rejected");
  const member = await addUser(org);
  const pending = await addUser(org, "member", "pending");
  const rejected = await addUser(org, "member", "rejected");
  await pool.query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'active',now())", [org, member]);
  await pool.query("INSERT INTO public.activity_events (organization_id,user_id,event_type,window_title,recorded_at) VALUES ($1,$2,'active_tick','private title',now())", [org, member]);
  return { org, manager, rejectedManager, member, pending, rejected };
}

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
}, 120_000);
afterAll(() => server?.stop());

suite("access hardening (00036, real PostgreSQL)", () => {
  it("a rejected manager reads no activity or shifts of the team; an approved one still does", async () => {
    const w = await world();
    for (const table of ["activity_events", "work_sessions"]) {
      const sql = `SELECT 1 FROM public.${table} WHERE organization_id=$1`;
      expect(await count(w.rejectedManager, sql, [w.org]), table).toBe(0);
      expect(await count(w.manager, sql, [w.org]), table).toBe(1);
      expect(await count(w.member, sql, [w.org]), table).toBe(1); // own rows
    }
  });

  it("only approved people see teammates; everyone still sees themselves", async () => {
    const w = await world();
    const others = "SELECT email FROM public.profiles WHERE id<>$1";
    for (const uid of [w.pending, w.rejected, w.rejectedManager]) expect(await count(uid, others, [uid])).toBe(0);
    for (const uid of [w.manager, w.member]) expect(await count(uid, others, [uid])).toBe(4);
    for (const uid of [w.pending, w.rejected, w.member]) expect(await count(uid, "SELECT 1 FROM public.profiles WHERE id=$1", [uid])).toBe(1);
  });

  it("nobody rewrites their displayed email, but other details still save", async () => {
    const w = await world();
    await expect(asUser(pool, w.member, "UPDATE public.profiles SET email='boss@x.io' WHERE id=$1", [w.member])).rejects.toMatchObject({ code: "42501" });
    expect(await count(w.member, "UPDATE public.profiles SET full_name='New', email=upper(email) WHERE id=$1 RETURNING id", [w.member])).toBe(1);
  });

  it("hand-entered time needs an approved member and 1 second to 24 hours", async () => {
    const w = await world();
    for (const uid of [w.pending, w.rejected]) await expect(addEntry(uid, w.org, 3600)).rejects.toMatchObject({ code: "42501" });
    for (const seconds of [-3600, 0, 86401]) await expect(addEntry(w.member, w.org, seconds)).rejects.toMatchObject({ code: "42501" });
    for (const uid of [w.member, w.manager]) await addEntry(uid, w.org, 86400);
  });

  it("a manager cannot set a guessable Team Code", async () => {
    const w = await world();
    for (const code of ["a", "       a", "x".repeat(21), null]) await expect(setCode(w.manager, w.org, code)).rejects.toMatchObject({ code: "23514" });
    expect(await setCode(w.manager, w.org, `NEWCODE-${w.org.slice(0, 6)}`)).toHaveLength(1);
  });

  const membership = async (org: string, uid: string) =>
    (await pool.query("SELECT id, approval_status::text status FROM public.organization_members WHERE organization_id=$1 AND user_id=$2", [org, uid])).rows[0] as { id: string; status: string } | undefined;
  const decide = async (by: string, org: string, uid: string, status: string) =>
    asUser(pool, by, "SELECT public.manager_set_member_approval($1,$2::public.approval_status)", [(await membership(org, uid))!.id, status]);
  const shift = async (uid: string) =>
    (await pool.query("SELECT w.status::text status, w.end_reason, (SELECT count(*)::int FROM public.time_entries t WHERE t.session_id=w.id) entries FROM public.work_sessions w WHERE user_id=$1", [uid])).rows[0];
  const audit = async (uid: string) =>
    (await pool.query("SELECT operation, actor_id, detail->>'reason' reason FROM public.attendance_audit WHERE user_id=$1 AND outcome='applied' ORDER BY id", [uid])).rows;

  it("nobody deletes, rejects or re-roles a member's row directly", async () => {
    const w = await world();
    const boss = await addUser(await newTeam(), "super_admin");
    const where = "WHERE organization_id=$1 AND user_id=$2 RETURNING id";
    for (const uid of [w.manager, w.rejectedManager, w.member, w.pending, boss]) {
      for (const target of [w.member, w.pending]) {
        for (const sql of ["DELETE FROM public.organization_members", "UPDATE public.organization_members SET approval_status='rejected'", "UPDATE public.organization_members SET approval_status='approved'", "UPDATE public.organization_members SET role='manager'"]) {
          expect(await asUser(pool, uid, `${sql} ${where}`, [w.org, target]), sql).toHaveLength(0);
        }
      }
    }
    expect((await membership(w.org, w.member))!.status).toBe("approved");
    expect(await shift(w.member)).toMatchObject({ status: "active", entries: 0 });
  });

  it("manager_remove_member still takes someone out: reason, shift ended and paid once, one audit row each", async () => {
    const w = await world();
    const [{ r }] = await asUser<{ r: { ok: boolean; closedShift: boolean } }>(pool, w.manager, "SELECT public.manager_remove_member($1,$2,'Left the company') AS r", [w.org, w.member]);
    expect(r).toMatchObject({ ok: true, closedShift: true });
    expect(await membership(w.org, w.member)).toBeUndefined();
    expect(await shift(w.member)).toMatchObject({ status: "completed", end_reason: "manager", entries: 1 });
    expect(await audit(w.member)).toEqual([
      { operation: "manager_clock_out", actor_id: w.manager, reason: "Left the company" },
      { operation: "member_removed", actor_id: w.manager, reason: "Left the company" },
    ]);
  });

  it("the approval function answers requests, and refuses to take an approved member out", async () => {
    const w = await world();
    await expect(decide(w.manager, w.org, w.member, "rejected")).rejects.toMatchObject({ code: "55000" });
    expect((await membership(w.org, w.member))!.status).toBe("approved");
    expect(await shift(w.member)).toMatchObject({ status: "active" });

    await decide(w.manager, w.org, w.pending, "approved");
    await decide(w.manager, w.org, w.pending, "approved"); // twice is harmless
    await decide(w.manager, w.org, w.rejected, "approved"); // a second chance
    const late = await addUser(w.org, "member", "pending");
    await decide(w.manager, w.org, late, "rejected");
    for (const [uid, status] of [[w.pending, "approved"], [w.rejected, "approved"], [late, "rejected"]]) {
      expect((await membership(w.org, uid))!.status).toBe(status);
      expect((await pool.query("SELECT approval_status::text s FROM public.profiles WHERE id=$1", [uid])).rows[0].s).toBe(status);
    }
  });

  it("only an approved manager of that team decides", async () => {
    const w = await world();
    const stranger = await addUser(await newTeam(), "manager");
    const boss = await addUser(await newTeam(), "super_admin");
    for (const uid of [w.rejectedManager, w.member, w.pending, stranger, boss]) {
      await expect(decide(uid, w.org, w.pending, "approved")).rejects.toMatchObject({ code: "42501" });
    }
    await expect(asUser(pool, null, "SELECT public.manager_set_member_approval($1,'approved')", [(await membership(w.org, w.pending))!.id], "anon")).rejects.toMatchObject({ code: "42501" });
  });

  it("one team's no does not lock the person out of another team", async () => {
    const w = await world();
    const other = await newTeam();
    const uid = await addUser(other);
    await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','pending')", [w.org, uid]);
    await decide(w.manager, w.org, uid, "rejected");
    expect((await pool.query("SELECT approval_status::text s FROM public.profiles WHERE id=$1", [uid])).rows[0].s).toBe("approved");
  });

  it("a super admin still assigns and removes managers, and the manager's open shift ends with it", async () => {
    const w = await world();
    const boss = await addUser(await newTeam(), "super_admin");
    await pool.query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'active',now()-interval '1 hour')", [w.org, w.manager]);
    expect(await asUser(pool, boss, "DELETE FROM public.organization_members WHERE organization_id=$1 AND user_id=$2 RETURNING id", [w.org, w.manager])).toHaveLength(1);
    expect(await shift(w.manager)).toEqual({ status: "completed", end_reason: "membership_ended", entries: 1 });
    expect(await audit(w.manager)).toEqual([{ operation: "membership_ended", actor_id: boss, reason: null }]);
    await asUser(pool, boss, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [w.org, w.manager]);
    expect((await membership(w.org, w.manager))!.status).toBe("approved");
  });

  it("the server's own key ends the shift too, only in that team, and a second time changes nothing", async () => {
    const w = await world();
    const elsewhere = await addUser(w.org, "manager");
    const second = await newTeam();
    await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [second, elsewhere]);
    await pool.query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'paused',now()-interval '1 hour')", [second, elsewhere]);
    await asUser(pool, null, "DELETE FROM public.organization_members WHERE organization_id=$1 AND user_id=$2", [w.org, elsewhere], "service_role");
    expect(await shift(elsewhere)).toMatchObject({ status: "paused" });

    const reject = () => asUser(pool, null, "UPDATE public.organization_members SET approval_status='rejected' WHERE organization_id=$1 AND user_id=$2", [w.org, w.member], "service_role");
    await reject();
    await reject();
    expect(await shift(w.member)).toEqual({ status: "completed", end_reason: "membership_ended", entries: 1 });
    expect(await audit(w.member)).toEqual([{ operation: "membership_ended", actor_id: "00000000-0000-0000-0000-000000000000", reason: null }]);
  });

  it("a clock-in under way when the membership ends does not survive it", async () => {
    const w = await world();
    const m = await addUser(w.org, "manager");
    const c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SET LOCAL ROLE authenticated");
    await c.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [m]);
    const { rows } = await c.query("SELECT public.attendance_command('clock_in',$1)->>'ok' ok", [w.org]);
    expect(rows[0].ok).toBe("true");
    const removal = pool.query("DELETE FROM public.organization_members WHERE organization_id=$1 AND user_id=$2", [w.org, m]);
    for (let i = 0; i < 200; i++) {
      if ((await pool.query("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted")).rowCount) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    await c.query("COMMIT");
    c.release();
    await removal;
    expect(await shift(m)).toMatchObject({ status: "completed", entries: 1 });
  });

  it("deleting an account or a whole team with open shifts still works", async () => {
    const w = await world();
    await pool.query("DELETE FROM auth.users WHERE id=$1", [w.member]);
    expect(await shift(w.member)).toBeUndefined();
    const m = await addUser(w.org);
    await pool.query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'active',now())", [w.org, m]);
    await pool.query("DELETE FROM public.organizations WHERE id=$1", [w.org]);
    expect(await shift(m)).toBeUndefined();
  });

  it("teammates stay readable when organization_members is locked down further", async () => {
    const w = await world();
    // As on a drifted project: an open read policy on profiles, a narrow one on memberships.
    await pool.query("CREATE POLICY open_read ON public.profiles FOR SELECT USING (true)");
    await pool.query(`CREATE POLICY narrow ON public.organization_members AS RESTRICTIVE FOR SELECT USING (user_id = auth.uid())`);
    try {
      expect(await count(w.member, "SELECT 1 FROM public.profiles WHERE id<>$1", [w.member])).toBe(4);
    } finally {
      await pool.query("DROP POLICY narrow ON public.organization_members");
      await pool.query("DROP POLICY open_read ON public.profiles");
    }
  });

  it("holds when run twice, and the rollback puts the old behaviour back", async () => {
    await server.applyFile("app", MIGRATION);
    const w = await world();
    const activity = () => count(w.rejectedManager, "SELECT 1 FROM public.activity_events WHERE organization_id=$1", [w.org]);
    expect(await activity()).toBe(0);
    await server.applyFile("app", ROLLBACK);
    expect(await activity()).toBe(1);
    expect(await setCode(w.manager, w.org, `a${w.org.slice(0, 3)}`)).toHaveLength(1);
    expect(await asUser(pool, w.manager, "UPDATE public.organization_members SET approval_status='rejected' WHERE organization_id=$1 AND user_id=$2 RETURNING id", [w.org, w.member])).toHaveLength(1);
    expect(await shift(w.member)).toMatchObject({ status: "active" }); // the gap is back
    await server.applyFile("app", ROLLBACK); // twice is harmless
    await server.applyFile("app", MIGRATION);
    expect(await activity()).toBe(0);
    await expect(decide(w.rejectedManager, w.org, w.pending, "approved")).rejects.toMatchObject({ code: "42501" });
  });
});
