import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;

const MIG = path.join(__dirname, "../../../supabase/migrations");
const FIXTURE = path.join(__dirname, "legacy-manager-slots.sql");
const f = (n: string) => path.join(MIG, n);
const M20 = f("00020_attendance_commands.sql");
const M21 = f("00021_time_entries_protection.sql");
const M22 = f("00022_attendance_write_lockdown.sql");
const M23 = f("00023_security_cleanup.sql");
const M24 = f("00024_registration_invitations_rate_limits.sql");

let server: TestServer;
beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
}, 120_000);
afterAll(() => server?.stop());

type Probe = { name: string; run: (p: Pool) => Promise<void> };
const ok = (p: Promise<unknown>) => p.then(() => true, () => false);

async function world(p: Pool) {
  const org = randomUUID();
  const teamCode = `K${org.slice(0, 7)}`.toUpperCase();
  await p.query("INSERT INTO public.organizations (id,name,slug,team_code,require_approval) VALUES ($1,'T',$2,$3,false)", [org, `s-${org}`, teamCode]);
  const user = async (role: string, orgId: string | null, approved = true) => {
    const id = randomUUID();
    await p.query("INSERT INTO auth.users (id,email,raw_user_meta_data) VALUES ($1,$2,$3)", [id, `${id}@t.io`, JSON.stringify({ role, username: `u${id.slice(0, 8)}` })]);
    await p.query("UPDATE public.profiles SET role=$2, approval_status=$3::public.approval_status, is_pending_signup=false WHERE id=$1", [id, role, approved ? "approved" : "pending"]);
    if (orgId) await p.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4::public.approval_status)", [orgId, id, role, approved ? "approved" : "pending"]);
    return id;
  };
  return { org, teamCode, user };
}

async function asService(p: Pool, sql: string, params: unknown[] = []) {
  const c = await p.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL ROLE service_role");
    await c.query(sql, params);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** What each application version does against the database, as plain SQL calls. */
const NEW_APP: Probe[] = [
  { name: "new: clock in (attendance_command)", run: async (p) => { const w = await world(p); const m = await w.user("member", w.org); const r = await asUser<{ r: { ok: boolean } }>(p, m, "SELECT public.attendance_command('clock_in',$1,NULL,NULL,'api',NULL,NULL) r", [w.org]); if (!r[0].r.ok) throw new Error("refused"); } },
  { name: "new: register employee (service-role join)", run: async (p) => { const w = await world(p); const m = await w.user("member", null, false); await asService(p, "SELECT public.join_org_by_team_code($1,$2)", [m, w.teamCode]); } },
  { name: "new: check Team Code (service role)", run: async (p) => { const w = await world(p); await asService(p, "SELECT * FROM public.verify_team_code($1)", [w.teamCode]); } },
  { name: "new: username login lookup (service role)", run: async (p) => { await asService(p, "SELECT public.get_email_by_username('x')"); } },
  { name: "new: manager approves a member", run: async (p) => { const w = await world(p); const mgr = await w.user("manager", w.org); const m = await w.user("member", w.org, false); const id = (await p.query("SELECT id FROM public.organization_members WHERE user_id=$1", [m])).rows[0].id; await asUser(p, mgr, "SELECT public.manager_set_member_approval($1,'approved')", [id]); } },
  { name: "new: rate limit counter", run: async (p) => { await asService(p, "SELECT public.rate_limit_hit('k',5,60)"); } },
  { name: "new: manager invites by email", run: async (p) => { const w = await world(p); const mgr = await w.user("manager", w.org); const r = await asUser<{ r: { ok: boolean } }>(p, mgr, "SELECT public.invite_member_by_email($1,'a@b.io') r", [w.org]); if (!r[0].r.ok) throw new Error("refused"); } },
];

const OLD_APP: Probe[] = [
  { name: "old: clock in (direct work_sessions insert)", run: async (p) => { const w = await world(p); const m = await w.user("member", w.org); await asUser(p, m, "INSERT INTO public.work_sessions (user_id, organization_id, status, started_at) VALUES ($1,$2,'active',now())", [m, w.org]); } },
  { name: "old: manager approves a time entry (direct update)", run: async (p) => { const w = await world(p); const mgr = await w.user("manager", w.org); const m = await w.user("member", w.org); const id = randomUUID(); await p.query("INSERT INTO public.time_entries (id,user_id,organization_id,started_at,ended_at,duration_seconds) VALUES ($1,$2,$3,now()-interval '1 hour',now(),3600)", [id, m, w.org]); const r = await asUser(p, mgr, "UPDATE public.time_entries SET approval_status='approved' WHERE id=$1 RETURNING id", [id]); if (r.length !== 1) throw new Error("no row"); await asUser(p, mgr, "UPDATE public.time_entries SET approval_status='rejected' WHERE id=$1", [id]); const after = (await p.query("SELECT approval_status FROM public.time_entries WHERE id=$1", [id])).rows[0].approval_status; if (after !== "rejected") throw new Error("not applied"); } },
  { name: "old: register employee (anonymous join RPC)", run: async (p) => { const w = await world(p); const m = await w.user("member", null, false); await asUser(p, null, "SELECT public.join_org_by_team_code($1,$2)", [m, w.teamCode], "anon"); } },
  { name: "old: check Team Code (anonymous RPC)", run: async (p) => { const w = await world(p); await asUser(p, null, "SELECT * FROM public.verify_team_code($1)", [w.teamCode], "anon"); } },
  { name: "old: username login lookup (anonymous RPC)", run: async (p) => { await asUser(p, null, "SELECT public.get_email_by_username('x')", [], "anon"); } },
  { name: "old: manager adds an approved member directly", run: async (p) => { const w = await world(p); const mgr = await w.user("manager", w.org); const m = await w.user("member", null, false); const r = await asUser(p, mgr, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','approved') RETURNING id", [w.org, m]); if (r.length !== 1) throw new Error("no row"); } },
  { name: "old: manager regenerates Team Code", run: async (p) => { const w = await world(p); const mgr = await w.user("manager", w.org); const r = await asUser(p, mgr, "UPDATE public.organizations SET team_code='ZZ'||$2, updated_at=now() WHERE id=$1 RETURNING id", [w.org, randomUUID().slice(0, 6)]); if (r.length !== 1) throw new Error("no row"); } },
];

const STATES: { name: string; files: string[] }[] = [
  { name: "before 00020", files: [] },
  { name: "after 00020", files: [M20] },
  { name: "after 00021", files: [M21] },
  { name: "after 00022", files: [M22] },
  { name: "after 00023", files: [M23] },
  { name: "after 00024", files: [M24] },
];

// true = the call works in that state. Columns follow STATES.
const EXPECTED: Record<string, boolean[]> = {
  "new: clock in (attendance_command)": [false, true, true, true, true, true],
  "new: register employee (service-role join)": [true, true, true, true, true, true],
  "new: check Team Code (service role)": [true, true, true, true, true, true],
  "new: username login lookup (service role)": [true, true, true, true, true, true],
  "new: manager approves a member": [true, true, true, true, true, true],
  "new: rate limit counter": [false, false, false, false, false, true],
  "new: manager invites by email": [false, false, false, false, false, true],
  "old: clock in (direct work_sessions insert)": [true, true, true, false, false, false],
  "old: manager approves a time entry (direct update)": [true, true, false, false, false, false],
  "old: register employee (anonymous join RPC)": [true, true, true, true, true, false],
  "old: check Team Code (anonymous RPC)": [true, true, true, true, true, false],
  "old: username login lookup (anonymous RPC)": [true, true, true, true, true, false],
  "old: manager adds an approved member directly": [true, true, true, true, true, false],
  "old: manager regenerates Team Code": [true, true, true, true, true, true],
};

suite("migration compatibility matrix (real Postgres)", () => {
  it("each application version works exactly where the matrix says", async () => {
    const db = "compat";
    await server.createDatabase(db, "00019_realtime_activity_publication.sql");
    await server.applyFile(db, FIXTURE);
    const p = server.pool(db);
    const got: Record<string, boolean[]> = {};
    for (const state of STATES) {
      for (const file of state.files) await server.applyFile(db, file);
      for (const probe of [...NEW_APP, ...OLD_APP]) {
        (got[probe.name] ??= []).push(await ok(probe.run(p)));
      }
    }
    expect(got).toEqual(EXPECTED);
  });

  it("00023 may come before the attendance migrations: old-app flows are unchanged by it", async () => {
    const db = "compat23first";
    await server.createDatabase(db, "00019_realtime_activity_publication.sql");
    await server.applyFile(db, FIXTURE);
    await server.applyFile(db, M23);
    const p = server.pool(db);
    for (const probe of OLD_APP) {
      // Everything an old app does still works after 00023 alone (anonymous RPCs, direct writes).
      expect(await ok(probe.run(p)), probe.name).toBe(true);
    }
  });

  it("00024 cannot be applied before 00023", async () => {
    await server.createDatabase("no23", "00022_attendance_write_lockdown.sql");
    await expect(server.applyFile("no23", M24)).rejects.toThrow(/00023/);
  });
});

suite("rollback of 00021", () => {
  it("restores the old direct time-entry writes and leaves rows and 00020 intact", async () => {
    const db = "rb21";
    await server.createDatabase(db, "00019_realtime_activity_publication.sql");
    await server.applyFile(db, FIXTURE);
    await server.applyFile(db, M20);
    await server.applyFile(db, M21);
    const p = server.pool(db);
    const oldApprove = OLD_APP.find((x) => x.name.startsWith("old: manager approves a time entry"))!;
    expect(await ok(oldApprove.run(p))).toBe(false);
    const before = (await p.query("SELECT count(*)::int n FROM public.time_entries")).rows[0].n;
    await server.applyFile(db, path.join(__dirname, "../../../supabase/rollbacks/00021_time_entries_protection.down.sql"));
    expect(await ok(oldApprove.run(p))).toBe(true);
    expect((await p.query("SELECT count(*)::int n FROM public.time_entries")).rows[0].n).toBeGreaterThanOrEqual(before);
    expect((await p.query("SELECT public.attendance_ready() r")).rows[0].r).toBe(true);
    await server.applyFile(db, M21); // and it can be applied again
    expect(await ok(oldApprove.run(p))).toBe(false);
  });
});
