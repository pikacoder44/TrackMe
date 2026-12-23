import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;
const file = (p: string) => path.resolve(__dirname, "../../../supabase", p);
const MIGRATION = file("migrations/00035_daily_report_access.sql");
const ROLLBACK = file("rollbacks/00035_daily_report_access.down.sql");

let server: TestServer;
let pool: Pool;

async function newTeam() {
  const id = randomUUID();
  await pool.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'T',$2)", [id, `s-${id}`]);
  return id;
}
async function addUser(org: string | null, role = "member", approval = "approved") {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, `${id}@t.io`]);
  await pool.query(
    "UPDATE public.profiles SET role=$2::public.user_role, approval_status=$3, is_pending_signup=false WHERE id=$1",
    [id, role, approval],
  );
  if (org) {
    await pool.query(
      "INSERT INTO public.organization_members (organization_id, user_id, role, approval_status) VALUES ($1,$2,$3::public.user_role,$4)",
      [org, id, role, approval],
    );
  }
  return id;
}
const addReport = async (org: string, manager: string) =>
  (await pool.query(
    "INSERT INTO public.daily_reports (organization_id, manager_id, file_url, file_name) VALUES ($1,$2,'data:text/plain;base64,c2VjcmV0','r.txt') RETURNING id",
    [org, manager],
  )).rows[0].id as string;
const read = (uid: string | null, org: string, role: "authenticated" | "anon" = "authenticated") =>
  asUser(pool, uid, "SELECT id, file_url FROM public.daily_reports WHERE organization_id=$1", [org], role);
const upload = (uid: string | null, org: string, manager = uid, role: "authenticated" | "anon" = "authenticated") =>
  asUser(pool, uid, "INSERT INTO public.daily_reports (organization_id, manager_id, file_url, file_name) VALUES ($1,$2,'x','x.txt')", [org, manager], role);

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
}, 120_000);
afterAll(() => server?.stop());

suite("daily reports (00035, real PostgreSQL)", () => {
  it("members, unapproved or removed people, other teams and visitors can do nothing", async () => {
    const org = await newTeam();
    const owner = await addUser(org, "manager");
    const report = await addReport(org, owner);
    const removed = await addUser(org, "manager");
    await pool.query("DELETE FROM public.organization_members WHERE user_id=$1", [removed]);
    const people: [string, string][] = [
      ["member", await addUser(org)],
      ["pending member", await addUser(org, "member", "pending")],
      ["pending manager", await addUser(org, "manager", "pending")],
      ["removed manager", removed],
      ["manager of another team", await addUser(await newTeam(), "manager")],
      ["account without a team", await addUser(null)],
    ];
    for (const [who, uid] of people) {
      expect(await read(uid, org), `${who} reads`).toEqual([]);
      expect(await asUser(pool, uid, "SELECT 1 FROM public.daily_reports WHERE id=$1", [report]), who).toEqual([]);
      await expect(upload(uid, org), `${who} uploads`).rejects.toMatchObject({ code: "42501" });
      expect(await asUser(pool, uid, "UPDATE public.daily_reports SET file_name='x' WHERE id=$1 RETURNING id", [report]), who).toEqual([]);
      expect(await asUser(pool, uid, "DELETE FROM public.daily_reports WHERE id=$1 RETURNING id", [report]), who).toEqual([]);
    }
    expect(await read(null, org, "anon").catch(() => [])).toEqual([]);
    await expect(upload(null, org, owner, "anon")).rejects.toMatchObject({ code: "42501" });
    expect((await pool.query("SELECT file_name FROM public.daily_reports WHERE organization_id=$1", [org])).rows).toEqual([{ file_name: "r.txt" }]);
  });

  it("approved managers of the team and super admins still read and upload", async () => {
    const org = await newTeam();
    const manager = await addUser(org, "manager");
    const second = await addUser(org, "manager");
    const admin = await addUser(null, "super_admin");
    await upload(manager, org);
    for (const uid of [manager, second, admin]) expect(await read(uid, org)).toHaveLength(1);
    await expect(upload(second, org, manager)).rejects.toMatchObject({ code: "42501" }); // not in someone else's name
  });

  it("holds when run twice, and the rollback puts the old access back", async () => {
    await server.createDatabase("undo");
    const app = pool;
    pool = server.pool("undo");
    try {
      const org = await newTeam();
      const manager = await addUser(org, "manager");
      const member = await addUser(org);
      await addReport(org, manager);
      await server.applyFile("undo", MIGRATION);
      expect(await read(member, org)).toEqual([]);
      await server.applyFile("undo", ROLLBACK);
      expect(await read(member, org)).toHaveLength(1); // what 00006 allowed
      await server.applyFile("undo", MIGRATION);
      expect(await read(member, org)).toEqual([]);
      expect(await read(manager, org)).toHaveLength(1);
    } finally {
      pool = app;
    }
  }, 60_000);
});

// docs/DATA_RETENTION.md and /privacy say exactly this. Change them with this test.
suite("what deleting an account removes (real PostgreSQL)", () => {
  /** Every public table that still mentions `needle` in any column. */
  async function mentions(needle: string) {
    const { rows } = await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
    );
    const found: string[] = [];
    for (const { tablename } of rows) {
      const { rows: hit } = await pool.query(`SELECT 1 FROM public."${tablename}" t WHERE t::text LIKE $1 LIMIT 1`, [`%${needle}%`]);
      if (hit.length) found.push(tablename);
    }
    return found;
  }
  const command = (uid: string, org: string, op: string, session: string | null = null) =>
    asUser<{ r: { ok: boolean; attendance: { session: { sessionId: string } | null } } }>(
      pool, uid, "SELECT public.attendance_command($1,$2,$3,gen_random_uuid(),'api',NULL,NULL) AS r", [op, org, session],
    ).then((r) => r[0].r);

  it("a member: activity, shifts and hours go; the attendance log and invitations stay", async () => {
    const org = await newTeam();
    const manager = await addUser(org, "manager");
    const member = await addUser(org);
    const email = `${member}@t.io`;
    const session = (await command(member, org, "clock_in")).attendance.session!.sessionId;
    await asUser(pool, member,
      "INSERT INTO public.activity_events (organization_id, user_id, session_id, event_type, window_title, idempotency_key, recorded_at) VALUES ($1,$2,$3,'active_tick','secret title',gen_random_uuid(),now())",
      [org, member, session]);
    expect((await command(member, org, "clock_out", session)).ok).toBe(true);
    await pool.query("INSERT INTO public.extension_pairing_codes (user_id, code_hash, expires_at) VALUES ($1,$2,now())", [member, randomUUID()]);
    await pool.query("INSERT INTO public.team_invitations (organization_id, email, invited_by, status, responded_by) VALUES ($1,$2,$3,'accepted',$4)", [org, email, manager, member]);
    expect(await mentions(member)).toEqual(expect.arrayContaining(["activity_events", "attendance_audit", "time_entries", "work_sessions"]));

    await pool.query("DELETE FROM auth.users WHERE id=$1", [member]);
    expect(await mentions(member)).toEqual(["attendance_audit", "team_invitations"]);
    expect(await mentions("secret title")).toEqual([]);
    expect((await pool.query("SELECT email FROM public.team_invitations WHERE organization_id=$1", [org])).rows).toEqual([{ email }]);
  });

  it("the attendance log cannot be edited or deleted, not even by the server's own role", async () => {
    for (const sql of ["DELETE FROM public.attendance_audit", "UPDATE public.attendance_audit SET actor_id=NULL", "TRUNCATE public.attendance_audit"]) {
      await expect(pool.query(sql)).rejects.toThrow();
      await expect(asUser(pool, null, sql, [], "service_role")).rejects.toThrow();
    }
  });

  it("a manager: their uploaded reports go too, the team's shifts and hours stay", async () => {
    const org = await newTeam();
    const manager = await addUser(org, "manager");
    const member = await addUser(org);
    const session = (await command(member, org, "clock_in")).attendance.session!.sessionId;
    await command(member, org, "clock_out", session);
    await addReport(org, manager);
    await pool.query("DELETE FROM auth.users WHERE id=$1", [manager]);
    const left = async (table: string) =>
      (await pool.query(`SELECT count(*)::int n FROM public.${table} WHERE organization_id=$1`, [org])).rows[0].n;
    expect(await left("daily_reports")).toBe(0);
    expect(await left("work_sessions")).toBe(1);
    expect(await left("time_entries")).toBe(1);
  });

  it("removing someone from a team deletes the membership only", async () => {
    const org = await newTeam();
    const manager = await addUser(org, "manager");
    const member = await addUser(org);
    const session = (await command(member, org, "clock_in")).attendance.session!.sessionId;
    await command(member, org, "clock_out", session);
    const [{ r }] = await asUser<{ r: { ok: boolean } }>(pool, manager, "SELECT public.manager_remove_member($1,$2,'left the company') AS r", [org, member]);
    expect(r.ok).toBe(true);
    const still = await mentions(member);
    expect(still).toEqual(expect.arrayContaining(["attendance_audit", "profiles", "time_entries", "work_sessions"]));
    expect(still).not.toContain("organization_members");
  });
});
