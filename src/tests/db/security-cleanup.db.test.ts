import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;

const MIG = path.join(__dirname, "../../../supabase/migrations");
const CLEANUP = path.join(MIG, "00023_security_cleanup.sql");
const DOWN = path.join(__dirname, "../../../supabase/rollbacks/00023_security_cleanup.down.sql");
const FIXTURE = path.join(__dirname, "legacy-manager-slots.sql");
const UP_TO_22 = "00022_attendance_write_lockdown.sql";

let server: TestServer;

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
}, 120_000);
afterAll(() => server?.stop());

/** A database that looks like hosted before this cleanup: 00001-00022 plus the legacy functions. */
async function hostedLike(name: string) {
  await server.createDatabase(name, UP_TO_22);
  await server.applyFile(name, FIXTURE);
  return server.pool(name);
}

async function world(p: Pool) {
  const org = randomUUID();
  await p.query("INSERT INTO public.organizations (id, name, slug, team_code, require_approval) VALUES ($1,'T',$2,$3,true)", [org, `s-${org}`, `C${org.slice(0, 7)}`]);
  const make = async (role: "member" | "manager" | "super_admin", opts: { approved?: boolean; org?: string | null } = {}) => {
    const id = randomUUID();
    const approved = opts.approved ?? true;
    await p.query("INSERT INTO auth.users (id, email) VALUES ($1,$2)", [id, `${id}@t.io`]);
    await p.query("UPDATE public.profiles SET role=$2, approval_status=$3::public.approval_status, is_pending_signup=$4 WHERE id=$1", [id, role, approved ? "approved" : "pending", !approved]);
    if (opts.org !== null) {
      await p.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4::public.approval_status)", [opts.org ?? org, id, role, approved ? "approved" : "pending"]);
    }
    return id;
  };
  return { org, make };
}

const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: { code?: string }) => e.code ?? "error");

async function asServiceRole(p: Pool, sql: string, params: unknown[] = []) {
  const c = await p.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL ROLE service_role");
    const r = await c.query(sql, params);
    await c.query("COMMIT");
    return r.rows;
  } finally {
    c.release();
  }
}

suite("the holes, before the cleanup (hosted-like database)", () => {
  it("any user can make themselves super admin, and become an approved manager of an empty team", async () => {
    const p = await hostedLike("before");
    const { org, make } = await world(p);
    const user = await make("member", { approved: false, org: null });
    expect(await code(asUser(p, user, "UPDATE public.profiles SET role='super_admin', approval_status='approved' WHERE id=$1", [user]))).toBe("ok");
    expect((await asUser<{ s: boolean }>(p, user, "SELECT public.is_super_admin() s"))[0].s).toBe(true);

    const emptyOrg = randomUUID();
    await p.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'E',$2)", [emptyOrg, `e-${emptyOrg}`]);
    const sneaky = await make("member", { org: null });
    expect(await code(asUser(p, sneaky, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [emptyOrg, sneaky]))).toBe("ok");

    const mgr = await make("manager");
    const other = await make("member", { org: null });
    expect(await code(asUser(p, mgr, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [org, other]))).toBe("ok");
  });

  it("the legacy function lets an anonymous caller approve any profile as manager and move attendance rows", async () => {
    const p = await hostedLike("before2");
    const { org, make } = await world(p);
    const victim = await make("member", { approved: false });
    const target = await make("member", { org: null });
    await p.query("INSERT INTO public.work_sessions (organization_id,user_id,status) VALUES ($1,$2,'completed')", [org, victim]);
    const sql = "SELECT public.claim_preapproved_manager($1,$2,'x@y.z','X','x')";
    expect(await code(asUser(p, null, sql, [victim, target], "anon"))).toBe("ok");
    expect((await p.query("SELECT role, approval_status FROM public.profiles WHERE id=$1", [target])).rows[0]).toEqual({ role: "manager", approval_status: "approved" });
    expect((await p.query("SELECT count(*)::int n FROM public.work_sessions WHERE user_id=$1", [target])).rows[0].n).toBe(1);
  });
});

suite("more holes, before the cleanup (hosted policies)", () => {
  it("anyone signed in can edit or create other people's profiles and approve themselves into any team", async () => {
    const p = await hostedLike("before3");
    const { org, make } = await world(p);
    const a = await make("member");
    const b = await make("member");
    const hit = await asUser(p, a, "UPDATE public.profiles SET full_name='hijacked', email='evil@x.io' WHERE id=$1 RETURNING id", [b]);
    expect(hit).toHaveLength(1);
    expect(await code(asUser(p, a, "INSERT INTO public.profiles (id,email,role,approval_status) VALUES ($1,'p@x.io','member','pending')", [randomUUID()]))).toBe("ok");

    // The original 00001 "first member" policy (only user_id = auth.uid()) may be what hosted has.
    await p.query(`DROP POLICY "First member (creator) can add themselves as owner" ON public.organization_members;
      CREATE POLICY "First member (creator) can add themselves as owner" ON public.organization_members FOR INSERT WITH CHECK (user_id = auth.uid())`);
    const outsider = await make("member", { org: null });
    expect(await code(asUser(p, outsider, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [org, outsider]))).toBe("ok");
  });
});

suite("membership re-pointing, before the cleanup", () => {
  it("a manager can hand a membership to another user or move it to another team they manage", async () => {
    const p = await hostedLike("before4");
    const { org, make } = await world(p);
    const org2 = randomUUID();
    await p.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'T2',$2)", [org2, `s-${org2}`]);
    const mgr = await make("manager");
    await p.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [org2, mgr]);
    const member = await make("member");
    const stranger = await make("member", { org: null, approved: false });
    expect(await code(asUser(p, mgr, "UPDATE public.organization_members SET user_id=$1, approval_status='approved' WHERE user_id=$2 AND organization_id=$3", [stranger, member, org]))).toBe("ok");
    expect((await p.query("SELECT approval_status FROM public.profiles WHERE id=$1", [stranger])).rows[0].approval_status).toBe("approved");
    const m2 = await make("member");
    expect(await asUser(p, mgr, "UPDATE public.organization_members SET organization_id=$1 WHERE user_id=$2 AND organization_id=$3 RETURNING id", [org2, m2, org])).toHaveLength(1);
  });
});

suite("after 00023", () => {
  let p: Pool;
  let w: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => {
    p = await hostedLike("clean");
    w = await world(p);
    await server.applyFile("clean", CLEANUP);
  }, 120_000);

  it("the legacy functions are gone and cannot be called", async () => {
    expect((await p.query("SELECT to_regprocedure('public.claim_preapproved_manager(uuid,uuid,text,text,text)') a, to_regprocedure('public.provision_manager_slot(text,text,text)') b")).rows[0]).toEqual({ a: null, b: null });
    expect(await code(asUser(p, null, "SELECT public.claim_preapproved_manager(NULL,$1,'a','b','c')", [randomUUID()], "anon"))).toBe("42883");
  });

  it("users cannot change their own role or approval, or create a privileged profile", async () => {
    const u = await w.make("member", { approved: false });
    for (const set of ["role='super_admin'", "role='manager'", "approval_status='approved'", "is_pending_signup=false"]) {
      expect(await code(asUser(p, u, `UPDATE public.profiles SET ${set} WHERE id=$1`, [u]))).toBe("42501");
    }
    const row = (await p.query("SELECT role, approval_status FROM public.profiles WHERE id=$1", [u])).rows[0];
    expect(row).toEqual({ role: "member", approval_status: "pending" });
    // Ordinary profile edits still work, including a no-op write of the same values.
    expect(await code(asUser(p, u, "UPDATE public.profiles SET full_name='New Name', role='member', approval_status='pending' WHERE id=$1", [u]))).toBe("ok");

    const fresh = await w.make("member", { org: null });
    await p.query("DELETE FROM public.profiles WHERE id=$1", [fresh]);
    expect(await code(asUser(p, fresh, "INSERT INTO public.profiles (id,email,role,approval_status) VALUES ($1,'a@b.c','super_admin','approved')", [fresh]))).toBe("42501");
    expect(await code(asUser(p, fresh, "INSERT INTO public.profiles (id,email,role,approval_status) VALUES ($1,'a@b.c','manager','approved')", [fresh]))).toBe("42501");
    expect(await code(asUser(p, fresh, "INSERT INTO public.profiles (id,email,role,approval_status) VALUES ($1,'a@b.c','manager','pending')", [fresh]))).toBe("ok");
  });

  it("users cannot change another person's profile", async () => {
    const a = await w.make("member");
    const b = await w.make("member");
    const res = await asUser(p, a, "UPDATE public.profiles SET full_name='hacked' WHERE id=$1 RETURNING id", [b]);
    expect(res).toHaveLength(0);
  });

  it("a super admin is exempt from the profile guard; the service role can change profiles", async () => {
    // A super admin's own row is the only one the "own profile" policy lets a client touch.
    const admin = await w.make("super_admin", { org: null });
    expect(await code(asUser(p, admin, "UPDATE public.profiles SET is_pending_signup=true, approval_status='pending' WHERE id=$1", [admin]))).toBe("ok");
    expect((await p.query("SELECT approval_status FROM public.profiles WHERE id=$1", [admin])).rows[0].approval_status).toBe("pending");
    const pending = await w.make("manager", { approved: false, org: null });
    await asServiceRole(p, "UPDATE public.profiles SET approval_status='approved', is_pending_signup=false WHERE id=$1", [pending]);
    expect((await p.query("SELECT approval_status FROM public.profiles WHERE id=$1", [pending])).rows[0].approval_status).toBe("approved");
  });

  it("managers still manage members; only a super admin writes manager rows", async () => {
    const mgr = await w.make("manager");
    const m1 = await w.make("member", { org: null });
    const m2 = await w.make("member", { org: null });
    const comgr = await w.make("manager");
    const ins = (uid: string, target: string, role: string) =>
      code(asUser(p, uid, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,'approved')", [w.org, target, role]));
    expect(await ins(mgr, m1, "member")).toBe("ok");
    expect(await ins(mgr, m2, "manager")).toBe("42501");
    expect(await code(asUser(p, mgr, "UPDATE public.organization_members SET approval_status='rejected' WHERE organization_id=$1 AND user_id=$2", [w.org, m1]))).toBe("ok");
    expect(await code(asUser(p, mgr, "UPDATE public.organization_members SET role='manager' WHERE organization_id=$1 AND user_id=$2", [w.org, m1]))).toBe("42501");
    const del = await asUser(p, mgr, "DELETE FROM public.organization_members WHERE organization_id=$1 AND user_id=$2 RETURNING id", [w.org, comgr]);
    expect(del).toHaveLength(0);
    expect(await asUser(p, mgr, "DELETE FROM public.organization_members WHERE organization_id=$1 AND user_id=$2 RETURNING id", [w.org, m1])).toHaveLength(1);

    const admin = await w.make("super_admin", { org: null });
    expect(await code(asUser(p, admin, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [w.org, m2]))).toBe("ok");
  });

  it("a manager cannot hand a membership to another user or move it to another team", async () => {
    const org2 = randomUUID();
    await p.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'T2',$2)", [org2, `s-${org2}`]);
    const mgr = await w.make("manager");
    await p.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [org2, mgr]);
    const member = await w.make("member");
    const stranger = await w.make("member", { org: null, approved: false });
    const upd = (set: string, ...args: unknown[]) => code(asUser(p, mgr, `UPDATE public.organization_members SET ${set} WHERE user_id=$1 AND organization_id=$2`, [member, w.org, ...args]));
    expect(await upd("user_id=$3", stranger)).toBe("42501");
    expect(await upd("user_id=$3, approval_status='approved'", stranger)).toBe("42501");
    expect(await upd("organization_id=$3", org2)).toBe("42501");
    expect(await upd("id=gen_random_uuid()")).toBe("42501");
    const row = (await p.query("SELECT user_id, organization_id FROM public.organization_members WHERE user_id=$1 AND organization_id=$2", [member, w.org])).rows;
    expect(row).toHaveLength(1);
    expect((await p.query("SELECT approval_status FROM public.profiles WHERE id=$1", [stranger])).rows[0].approval_status).toBe("pending");

    // Legitimate manager work is untouched.
    expect(await upd("approval_status='rejected'")).toBe("ok");
    expect(await upd("approval_status='approved'")).toBe("ok");
    // PostgREST upsert on the same user and team writes the same keys back.
    expect(await code(asUser(p, mgr, `INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','approved')
      ON CONFLICT (organization_id,user_id) DO UPDATE SET organization_id=EXCLUDED.organization_id, user_id=EXCLUDED.user_id, role=EXCLUDED.role, approval_status=EXCLUDED.approval_status`, [w.org, member]))).toBe("ok");

    // A super admin and the service role may still move rows.
    const admin = await w.make("super_admin", { org: null });
    expect(await code(asUser(p, admin, "UPDATE public.organization_members SET organization_id=$1 WHERE user_id=$2 AND organization_id=$3", [org2, member, w.org]))).toBe("ok");
    await asServiceRole(p, "UPDATE public.organization_members SET organization_id=$1 WHERE user_id=$2 AND organization_id=$3", [w.org, member, org2]);
    expect((await p.query("SELECT count(*)::int n FROM public.organization_members WHERE user_id=$1 AND organization_id=$2", [member, w.org])).rows[0].n).toBe(1);
  });

  it("a user cannot make themselves manager of an empty team", async () => {
    const emptyOrg = randomUUID();
    await p.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'E',$2)", [emptyOrg, `e-${emptyOrg}`]);
    const u = await w.make("member", { org: null });
    expect(await code(asUser(p, u, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [emptyOrg, u]))).toBe("42501");
  });

  it("profiles can only be edited or created by their owner (or a super admin), despite the open policies", async () => {
    const a = await w.make("member");
    const b = await w.make("member");
    expect(await asUser(p, a, "UPDATE public.profiles SET full_name='hijacked', email='evil@x.io' WHERE id=$1 RETURNING id", [b])).toHaveLength(0);
    expect(await code(asUser(p, a, "INSERT INTO public.profiles (id,email,role,approval_status) VALUES ($1,'p@x.io','member','pending')", [randomUUID()]))).toBe("42501");
    expect(await asUser(p, a, "UPDATE public.profiles SET full_name='Mine' WHERE id=$1 RETURNING id", [a])).toHaveLength(1);
    const admin = await w.make("super_admin", { org: null });
    expect(await asUser(p, admin, "UPDATE public.profiles SET approval_status='approved', is_pending_signup=false WHERE id=$1 RETURNING id", [b])).toHaveLength(1);
    expect(await code(asUser(p, null, "UPDATE public.profiles SET full_name='x'", [], "anon"))).toBe("42501");
  });

  it("nobody approves their own way into a team; managers still add approved members", async () => {
    const outsider = await w.make("member", { org: null });
    const ins = (status: string) => code(asUser(p, outsider, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member',$3::public.approval_status)", [w.org, outsider, status]));
    expect(await ins("approved")).toBe("42501");
    expect(await ins("pending")).toBe("ok");
    expect(await code(asUser(p, outsider, "UPDATE public.organization_members SET approval_status='approved' WHERE user_id=$1", [outsider]))).toBe("ok"); // 0 rows: no policy lets a member do it
    expect((await p.query("SELECT approval_status FROM public.organization_members WHERE user_id=$1", [outsider])).rows[0].approval_status).toBe("pending");
  });

  it("the member-approval trigger keeps working when a manager approves through the client", async () => {
    const mgr = await w.make("manager");
    const member = await w.make("member", { approved: false });
    const res = await asUser(p, mgr, "UPDATE public.organization_members SET approval_status='approved' WHERE user_id=$1 AND organization_id=$2 RETURNING id", [member, w.org]);
    expect(res).toHaveLength(1);
    const prof = (await p.query("SELECT approval_status, is_pending_signup FROM public.profiles WHERE id=$1", [member])).rows[0];
    expect(prof).toEqual({ approval_status: "approved", is_pending_signup: false });
  });

  it("works without the profiles foreign key, like hosted", async () => {
    expect((await p.query("SELECT count(*)::int n FROM pg_constraint WHERE conrelid='public.profiles'::regclass AND contype='f'")).rows[0].n).toBe(0);
  });

  it("registration and approval functions still work", async () => {
    const teamCode = (await p.query("SELECT team_code FROM public.organizations WHERE id=$1", [w.org])).rows[0].team_code;
    const id = randomUUID();
    await p.query("INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1,$2,'{\"role\":\"member\"}')", [id, `${id}@t.io`]);
    const res = await asUser<{ r: { success: boolean } }>(p, null, "SELECT public.join_org_by_team_code($1,$2) r", [id, teamCode], "anon");
    expect(res[0].r.success).toBe(true);
    const mgr = await w.make("manager");
    const membership = (await p.query("SELECT id FROM public.organization_members WHERE user_id=$1", [id])).rows[0].id;
    await asUser(p, mgr, "SELECT public.manager_set_member_approval($1,'approved')", [membership]);
    expect((await p.query("SELECT approval_status FROM public.profiles WHERE id=$1", [id])).rows[0].approval_status).toBe("approved");
  });

  it("attendance and manual time entries still work; truncate and anonymous writes are closed", async () => {
    const emp = await w.make("member");
    const mgr = await w.make("manager");
    const cmd = (op: string, session: string | null = null) =>
      asUser<{ r: { ok: boolean; attendance: { session: { sessionId: string } | null }; completed?: { timeEntryId: string } } }>(
        p, emp, "SELECT public.attendance_command($1,$2,$3,NULL,'api',NULL,NULL) r", [op, w.org, session]).then((x) => x[0].r);
    const sid = (await cmd("clock_in")).attendance.session!.sessionId;
    const entry = (await cmd("clock_out", sid)).completed!.timeEntryId;
    const adj = await asUser<{ r: { ok: boolean } }>(p, mgr, "SELECT public.attendance_review_entry($1,'approved',NULL) r", [entry]);
    expect(adj[0].r.ok).toBe(true);

    expect(await code(asUser(p, emp, "INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual','pending',now()-interval '1 hour',now(),3600)", [w.org, emp]))).toBe("ok");
    expect(await code(asUser(p, emp, "UPDATE public.time_entries SET description='note' WHERE user_id=$1 AND entry_type='manual'", [emp]))).toBe("ok");
    expect(await code(asUser(p, emp, "INSERT INTO public.activity_events (organization_id,user_id,event_type,recorded_at) VALUES ($1,$2,'active_tick',now())", [w.org, emp]))).toBe("ok");

    for (const table of ["activity_events", "time_entries", "profiles", "organization_members", "organizations"]) {
      expect(await code(asUser(p, emp, `TRUNCATE public.${table}`))).toBe("42501");
      expect(await code(asUser(p, null, `TRUNCATE public.${table}`, [], "anon"))).toBe("42501");
    }
    expect(await code(asUser(p, null, "INSERT INTO public.time_entries (organization_id,user_id,entry_type,started_at) VALUES ($1,$1,'manual',now())", [w.org], "anon"))).toBe("42501");
    expect(await code(asUser(p, emp, "DELETE FROM public.time_entries WHERE user_id=$1", [emp]))).toBe("42501");
    expect((await p.query("SELECT has_table_privilege('authenticated','public.time_entries','INSERT') i, has_table_privilege('authenticated','public.time_entries','UPDATE') u")).rows[0]).toEqual({ i: true, u: true });
    expect((await asServiceRole(p, "SELECT count(*)::int n FROM public.time_entries"))[0].n).toBeGreaterThan(0);
  });
});

suite("00023 safety", () => {
  const tables = ["profiles", "organizations", "organization_members", "projects", "time_entries", "activity_events"];

  it("never changes a row", async () => {
    const p = await hostedLike("rows");
    const { org, make } = await world(p);
    const emp = await make("member");
    await p.query("INSERT INTO public.work_sessions (organization_id,user_id,status) VALUES ($1,$2,'completed')", [org, emp]);
    await p.query("INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual','approved',now(),now(),5)", [org, emp]);
    await p.query("INSERT INTO public.activity_events (organization_id,user_id,event_type) VALUES ($1,$2,'break_start')", [org, emp]);
    const digest = async () => (await Promise.all([...tables, "work_sessions"].map(async (t) =>
      (await p.query(`SELECT '${t}' t, count(*)::int n, md5(string_agg(x::text, '|' ORDER BY x::text)) h FROM public.${t} x`)).rows[0]))).map((r) => `${r.t}:${r.n}:${r.h}`);
    const before = await digest();
    await server.applyFile("rows", CLEANUP);
    expect(await digest()).toEqual(before);
  });

  it("rollback restores the exact earlier grants, policies and triggers", async () => {
    const p = await hostedLike("roll2");
    const state = async () => ({
      grants: (await p.query(`SELECT c.relname, pg_get_userbyid(a.grantee) g, a.privilege_type, a.is_grantable
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public',
        LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
        WHERE c.relkind IN ('r','p') AND c.relname <> 'security_cleanup_snapshot' ORDER BY 1,2,3`)).rows,
      policies: (await p.query("SELECT tablename, policyname, cmd, permissive, roles::text, qual, with_check FROM pg_policies WHERE schemaname='public' ORDER BY 1,2")).rows,
      triggers: (await p.query("SELECT tgrelid::regclass::text t, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1,2")).rows,
    });
    const before = await state();
    await server.applyFile("roll2", CLEANUP);
    expect(await state()).not.toEqual(before);
    await server.applyFile("roll2", DOWN);
    const after = await state();
    expect(after.grants).toEqual(before.grants);
    expect(after.policies).toEqual(before.policies);
    expect(after.triggers).toEqual(before.triggers);
    // The legacy functions are back, but not callable by the API roles.
    const f = await p.query(`SELECT has_function_privilege('anon','public.claim_preapproved_manager(uuid,uuid,text,text,text)','EXECUTE') a,
      has_function_privilege('authenticated','public.provision_manager_slot(text,text,text)','EXECUTE') b,
      to_regclass('public.security_cleanup_snapshot') s`);
    expect(f.rows[0]).toEqual({ a: false, b: false, s: null });
  });

  it("stops and changes nothing if something still depends on a legacy function", async () => {
    for (const [name, ddl] of [
      ["dep1", "CREATE FUNCTION public.uses_legacy() RETURNS void LANGUAGE sql AS $$ SELECT public.claim_preapproved_manager(NULL, gen_random_uuid(), 'a','b','c') $$"],
      ["dep2", "CREATE VIEW public.legacy_view AS SELECT public.provision_manager_slot('a','b','c') x"],
    ] as const) {
      const p = await hostedLike(name);
      await p.query(ddl);
      await expect(server.applyFile(name, CLEANUP)).rejects.toThrow();
      expect((await p.query("SELECT to_regprocedure('public.claim_preapproved_manager(uuid,uuid,text,text,text)') a, to_regclass('public.security_cleanup_snapshot') s")).rows[0].s).toBeNull();
      expect((await p.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname='profiles_protect'")).rows[0].n).toBe(0);
    }
  });

  it("still drops the legacy functions when they mention each other", async () => {
    const p = await hostedLike("mention");
    await p.query(`CREATE OR REPLACE FUNCTION public.provision_manager_slot(p_full_name text, p_username text, p_email text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN jsonb_build_object('see', 'claim_preapproved_manager provision_manager_slot'); END $$`);
    await server.applyFile("mention", CLEANUP);
    expect((await p.query("SELECT to_regprocedure('public.provision_manager_slot(text,text,text)') a, to_regprocedure('public.claim_preapproved_manager(uuid,uuid,text,text,text)') b")).rows[0]).toEqual({ a: null, b: null });
  });

  it("stops if a table privilege was granted by someone other than the owner", async () => {
    const p = await hostedLike("grantor");
    await p.query("CREATE ROLE grantor_x NOLOGIN; GRANT TRUNCATE ON public.profiles TO grantor_x WITH GRANT OPTION; SET ROLE grantor_x; GRANT TRUNCATE ON public.profiles TO anon; RESET ROLE");
    await expect(server.applyFile("grantor", CLEANUP)).rejects.toThrow();
    expect((await p.query("SELECT to_regprocedure('public.provision_manager_slot(text,text,text)') a, count(*)::int n FROM pg_trigger WHERE tgname='profiles_protect'")).rows[0].n).toBe(0);
  });

  it("works in either order with the attendance migrations, and twice", async () => {
    await server.createDatabase("early", "00019_realtime_activity_publication.sql");
    const p = server.pool("early");
    await server.applyFile("early", FIXTURE);
    await server.applyFile("early", CLEANUP);
    for (const f of ["00020_attendance_commands.sql", "00021_time_entries_protection.sql", UP_TO_22]) {
      await server.applyFile("early", path.join(MIG, f));
    }
    expect((await p.query("SELECT public.attendance_ready() r")).rows[0].r).toBe(true);
    await server.applyFile("early", CLEANUP); // re-run is harmless
    expect((await p.query("SELECT count(*)::int n FROM public.security_cleanup_snapshot WHERE kind='function'")).rows[0].n).toBe(2);
  });

  it("a database without the legacy functions (a clean install) applies fine", async () => {
    await server.createDatabase("fresh", UP_TO_22);
    await server.applyFile("fresh", CLEANUP);
    expect((await server.pool("fresh").query("SELECT count(*)::int n FROM public.security_cleanup_snapshot WHERE kind='function'")).rows[0].n).toBe(0);
  });
});
