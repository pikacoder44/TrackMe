import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;

const MIG = path.join(__dirname, "../../../supabase/migrations");
const UP = path.join(MIG, "00024_registration_invitations_rate_limits.sql");
const DOWN = path.join(__dirname, "../../../supabase/rollbacks/00024_registration_invitations_rate_limits.down.sql");
const UP_TO_22 = "00022_attendance_write_lockdown.sql";
const CLEANUP = path.join(MIG, "00023_security_cleanup.sql");
const FIXTURE = path.join(__dirname, "legacy-manager-slots.sql");

/** Like hosted: 00001-00022, the legacy fixture (no recursive 00013 policy), then 00023 and optionally 00024. */
async function hostedLike(name: string, with24: boolean) {
  await server.createDatabase(name, UP_TO_22);
  await server.applyFile(name, FIXTURE);
  await server.applyFile(name, CLEANUP);
  if (with24) await server.applyFile(name, UP);
  return server.pool(name);
}

let server: TestServer;
let p: Pool;

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  p = await hostedLike("main", true);
}, 120_000);
afterAll(() => server?.stop());

const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: { code?: string }) => e.code ?? "error");

async function asService<T = Record<string, unknown>>(pool: Pool, sql: string, params: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL ROLE service_role");
    const r = await c.query(sql, params);
    await c.query("COMMIT");
    return r.rows as T[];
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

async function newOrg(pool: Pool, requireApproval = true) {
  const id = randomUUID();
  const teamCode = `C${id.slice(0, 7)}`.toUpperCase();
  await pool.query("INSERT INTO public.organizations (id,name,slug,team_code,require_approval) VALUES ($1,'T',$2,$3,$4)", [id, `s-${id}`, teamCode, requireApproval]);
  return { id, teamCode };
}

async function newUser(
  pool: Pool,
  role: "member" | "manager" | "super_admin" = "member",
  opts: { org?: string; approved?: boolean; email?: string; confirmed?: boolean } = {},
) {
  const id = randomUUID();
  const email = opts.email ?? `${id}@t.io`;
  await pool.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_user_meta_data) VALUES ($1,$2,$3,$4)", [
    id, email, opts.confirmed === false ? null : new Date(), JSON.stringify({ role: role === "manager" ? "manager" : "member" }),
  ]);
  const approved = opts.approved ?? role !== "member";
  await pool.query("UPDATE public.profiles SET role=$2, approval_status=$3::public.approval_status, is_pending_signup=$4 WHERE id=$1", [id, role, approved ? "approved" : "pending", !approved]);
  if (opts.org) {
    await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4::public.approval_status)", [opts.org, id, role, approved ? "approved" : "pending"]);
  }
  return { id, email };
}

const profile = async (id: string) => (await p.query("SELECT role, approval_status, is_pending_signup FROM public.profiles WHERE id=$1", [id])).rows[0];
const memberships = async (id: string) => (await p.query("SELECT organization_id, role, approval_status FROM public.organization_members WHERE user_id=$1", [id])).rows;

suite("Team Code registration", () => {
  it("the join function, username lookup and code check are closed to anonymous and signed-in callers", async () => {
    const org = await newOrg(p);
    const victim = await newUser(p, "member");
    for (const role of ["anon", "authenticated"] as const) {
      const uid = role === "anon" ? null : victim.id;
      expect(await code(asUser(p, uid, "SELECT public.join_org_by_team_code($1,$2)", [victim.id, org.teamCode], role))).toBe("42501");
      expect(await code(asUser(p, uid, "SELECT public.get_email_by_username('anyone')", [], role))).toBe("42501");
      expect(await code(asUser(p, uid, "SELECT * FROM public.verify_team_code($1)", [org.teamCode], role))).toBe("42501");
    }
    expect(await memberships(victim.id)).toEqual([]);
  });

  it("registering another user's id as an attacker changes nothing", async () => {
    const org = await newOrg(p);
    const attacker = await newUser(p, "member");
    const victim = await newUser(p, "member");
    // The only route left is the user's own client, and it cannot insert memberships.
    const ins = (uid: string) => code(asUser(p, attacker.id, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','pending')", [org.id, uid]));
    expect(await ins(victim.id)).toBe("42501");
    expect(await ins(attacker.id)).toBe("42501");
    expect(await memberships(victim.id)).toEqual([]);
    expect(await memberships(attacker.id)).toEqual([]);
  });

  it("a real new member joins with the server-held id: pending when approval is required", async () => {
    const org = await newOrg(p, true);
    const u = await newUser(p, "member", { approved: false });
    const [{ r }] = await asService<{ r: { success: boolean; approval_status: string } }>(p, "SELECT public.join_org_by_team_code($1,$2) r", [u.id, ` ${org.teamCode.toLowerCase()} `]);
    expect(r).toMatchObject({ success: true, approval_status: "pending" });
    expect(await memberships(u.id)).toEqual([{ organization_id: org.id, role: "member", approval_status: "pending" }]);
    expect(await profile(u.id)).toEqual({ role: "member", approval_status: "pending", is_pending_signup: true });
  });

  it("joins as approved when the team does not require approval, and the profile follows", async () => {
    const org = await newOrg(p, false);
    const u = await newUser(p, "member", { approved: false });
    const [{ r }] = await asService<{ r: { approval_status: string } }>(p, "SELECT public.join_org_by_team_code($1,$2) r", [u.id, org.teamCode]);
    expect(r.approval_status).toBe("approved");
    expect(await profile(u.id)).toEqual({ role: "member", approval_status: "approved", is_pending_signup: false });
  });

  it("refuses a wrong code, a missing user, and manager or super admin accounts", async () => {
    const org = await newOrg(p, false);
    const u = await newUser(p, "member", { approved: false });
    const mgr = await newUser(p, "manager");
    const sa = await newUser(p, "super_admin");
    const join = async (id: string, c: string) => (await asService<{ r: { success: boolean } }>(p, "SELECT public.join_org_by_team_code($1,$2) r", [id, c]))[0].r.success;
    expect(await join(u.id, "WRONGCODE")).toBe(false);
    expect(await join(randomUUID(), org.teamCode)).toBe(false);
    expect(await join(mgr.id, org.teamCode)).toBe(false);
    expect(await join(sa.id, org.teamCode)).toBe(false);
    expect(await memberships(u.id)).toEqual([]);
    expect(await memberships(mgr.id)).toEqual([]);
    expect(await profile(mgr.id)).toMatchObject({ role: "manager", approval_status: "approved" });
    expect(await profile(sa.id)).toMatchObject({ role: "super_admin" });
  });

  it("repeating a join never reverses a rejection or an approval", async () => {
    const org = await newOrg(p, false);
    const u = await newUser(p, "member", { approved: false });
    await asService(p, "SELECT public.join_org_by_team_code($1,$2)", [u.id, org.teamCode]);
    await p.query("UPDATE public.organization_members SET approval_status='rejected' WHERE user_id=$1", [u.id]);
    const [{ r }] = await asService<{ r: { approval_status: string } }>(p, "SELECT public.join_org_by_team_code($1,$2) r", [u.id, org.teamCode]);
    expect(r.approval_status).toBe("rejected");
    expect((await memberships(u.id))).toHaveLength(1);
    expect((await memberships(u.id))[0].approval_status).toBe("rejected");
  });

  it("existing approval flow still works after a join", async () => {
    const org = await newOrg(p, true);
    const mgr = await newUser(p, "manager", { org: org.id });
    const u = await newUser(p, "member", { approved: false });
    await asService(p, "SELECT public.join_org_by_team_code($1,$2)", [u.id, org.teamCode]);
    const mid = (await p.query("SELECT id FROM public.organization_members WHERE user_id=$1", [u.id])).rows[0].id;
    await asUser(p, mgr.id, "SELECT public.manager_set_member_approval($1,'approved')", [mid]);
    expect(await profile(u.id)).toMatchObject({ approval_status: "approved" });
  });
});

suite("organizations", () => {
  it("a signed-in user, a member or a manager cannot create or delete an organization", async () => {
    const org = await newOrg(p);
    const user = await newUser(p, "member");
    const mgr = await newUser(p, "manager", { org: org.id });
    for (const u of [user, mgr]) {
      expect(await code(asUser(p, u.id, "INSERT INTO public.organizations (name,slug,team_code) VALUES ('X',$1,$2)", [`x-${u.id}`, `X${u.id.slice(0, 7)}`]))).toBe("42501");
      await asUser(p, u.id, "DELETE FROM public.organizations WHERE id=$1", [org.id]);
    }
    expect(await code(asUser(p, null, "INSERT INTO public.organizations (name,slug,team_code) VALUES ('X','anon-x','ANONX123')", [], "anon"))).toMatch(/42501/);
    expect((await p.query("SELECT count(*)::int n FROM public.organizations WHERE id=$1", [org.id])).rows[0].n).toBe(1);
  });

  it("a super admin can create organizations", async () => {
    const sa = await newUser(p, "super_admin");
    const id = randomUUID();
    await asUser(p, sa.id, "INSERT INTO public.organizations (id,name,slug,team_code) VALUES ($1,'N',$2,$3)", [id, `n-${id}`, `N${id.slice(0, 7)}`]);
    expect((await p.query("SELECT count(*)::int n FROM public.organizations WHERE id=$1", [id])).rows[0].n).toBe(1);
  });

  it("a manager may change the Team Code and approval setting but nothing else", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    const code2 = `Z${randomUUID().slice(0, 7)}`.toUpperCase();
    const res = await asUser(p, mgr.id, "UPDATE public.organizations SET team_code=$2, require_approval=false WHERE id=$1 RETURNING id", [org.id, code2]);
    expect(res).toHaveLength(1);
    for (const set of ["name='Hijack'", "slug='hijack'", "color='#000'"]) {
      expect(await code(asUser(p, mgr.id, `UPDATE public.organizations SET ${set} WHERE id=$1`, [org.id]))).toBe("42501");
    }
    const sa = await newUser(p, "super_admin");
    await asUser(p, sa.id, "UPDATE public.organizations SET name='Renamed' WHERE id=$1", [org.id]);
    expect((await p.query("SELECT name FROM public.organizations WHERE id=$1", [org.id])).rows[0].name).toBe("Renamed");
  });
});

suite("invitations", () => {
  const invite = (uid: string, org: string, email: string) =>
    asUser<{ r: { ok: boolean; code?: string; invitation_id?: string } }>(p, uid, "SELECT public.invite_member_by_email($1,$2) r", [org, email]).then((x) => x[0].r);
  const respond = (uid: string, id: string, accept: boolean) =>
    asUser<{ r: { ok: boolean; code?: string } }>(p, uid, "SELECT public.respond_to_invitation($1,$2) r", [id, accept]).then((x) => x[0].r);

  it("inviting does not enrol an existing account; accepting does", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    const target = await newUser(p, "member", { approved: false });
    const r = await invite(mgr.id, org.id, target.email.toUpperCase());
    expect(r.ok).toBe(true);
    expect(await memberships(target.id)).toEqual([]);
    const mine = await asUser<{ id: string }>(p, target.id, "SELECT * FROM public.list_my_invitations()");
    expect(mine.map((i) => i.id)).toEqual([r.invitation_id]);
    expect(await respond(target.id, r.invitation_id!, true)).toEqual({ ok: true, status: "accepted" });
    expect(await memberships(target.id)).toEqual([{ organization_id: org.id, role: "member", approval_status: "approved" }]);
    expect(await profile(target.id)).toMatchObject({ approval_status: "approved", is_pending_signup: false });
    expect(await respond(target.id, r.invitation_id!, true)).toMatchObject({ ok: false, code: "not_pending" });
  });

  it("declining creates no membership; duplicates return the same invitation", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    const target = await newUser(p, "member", { approved: false });
    const a = await invite(mgr.id, org.id, target.email);
    const b = await invite(mgr.id, org.id, target.email);
    expect(b.invitation_id).toBe(a.invitation_id);
    expect(await respond(target.id, a.invitation_id!, false)).toEqual({ ok: true, status: "declined" });
    expect(await memberships(target.id)).toEqual([]);
    const c = await invite(mgr.id, org.id, target.email); // a new invitation after a decline
    expect(c.invitation_id).not.toBe(a.invitation_id);
  });

  it("invitations to addresses without an account give the same answer", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    const known = await invite(mgr.id, org.id, (await newUser(p, "member")).email);
    const unknown = await invite(mgr.id, org.id, "nobody@nowhere.io");
    expect(Object.keys(known).sort()).toEqual(Object.keys(unknown).sort());
    expect(unknown.ok).toBe(true);
  });

  it("unauthorized people cannot invite, list or revoke", async () => {
    const orgA = await newOrg(p);
    const orgB = await newOrg(p);
    const mgrA = await newUser(p, "manager", { org: orgA.id });
    const pendingMgr = await newUser(p, "manager", { org: orgA.id, approved: false });
    const member = await newUser(p, "member", { org: orgA.id, approved: true });
    const sa = await newUser(p, "super_admin");
    const target = await newUser(p, "member");
    expect(await invite(mgrA.id, orgB.id, target.email)).toMatchObject({ ok: false, code: "forbidden" }); // other workspace
    expect(await invite(pendingMgr.id, orgA.id, target.email)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await invite(member.id, orgA.id, target.email)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await invite(sa.id, orgA.id, target.email)).toMatchObject({ ok: false, code: "forbidden" }); // no employee scope
    expect(await code(asUser(p, null, "SELECT public.invite_member_by_email($1,$2)", [orgA.id, target.email], "anon"))).toBe("42501");
    expect(await invite(mgrA.id, orgA.id, "not-an-email")).toMatchObject({ ok: false, code: "invalid_email" });

    const ok = await invite(mgrA.id, orgA.id, target.email);
    expect(await code(asUser(p, target.id, "SELECT * FROM public.team_invitations"))).toBe("42501"); // no table access
    expect(await asUser(p, member.id, "SELECT * FROM public.list_org_invitations($1)", [orgA.id])).toEqual([]);
    expect(await asUser(p, (await newUser(p, "manager", { org: orgB.id })).id, "SELECT * FROM public.list_org_invitations($1)", [orgA.id])).toEqual([]);
    expect(await asUser(p, mgrA.id, "SELECT * FROM public.list_org_invitations($1)", [orgA.id])).toHaveLength(1);
    const otherMgr = await newUser(p, "manager", { org: orgB.id });
    const rev = await asUser<{ r: { ok: boolean } }>(p, otherMgr.id, "SELECT public.revoke_invitation($1) r", [ok.invitation_id]);
    expect(rev[0].r.ok).toBe(false);
    expect(await respond(target.id, ok.invitation_id!, true)).toMatchObject({ ok: true });
  });

  it("only the invited, confirmed address can answer; others see 'not found'", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    const target = await newUser(p, "member", { approved: false });
    const stranger = await newUser(p, "member", { approved: false });
    const unconfirmed = await newUser(p, "member", { approved: false, email: "squat@t.io", confirmed: false });
    const inv = await invite(mgr.id, org.id, target.email);
    const inv2 = await invite(mgr.id, org.id, "squat@t.io");
    expect(await respond(stranger.id, inv.invitation_id!, true)).toMatchObject({ ok: false, code: "not_found" });
    expect(await respond(unconfirmed.id, inv2.invitation_id!, true)).toMatchObject({ ok: false, code: "not_found" });
    expect(await asUser(p, stranger.id, "SELECT * FROM public.list_my_invitations()")).toEqual([]);
    // Changing the editable profile email does not grant access.
    await asUser(p, stranger.id, "UPDATE public.profiles SET email=$2 WHERE id=$1", [stranger.id, target.email]);
    expect(await respond(stranger.id, inv.invitation_id!, true)).toMatchObject({ ok: false, code: "not_found" });
    expect(await memberships(stranger.id)).toEqual([]);
  });

  it("expired and revoked invitations cannot be accepted; managers and super admins cannot take one", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    const target = await newUser(p, "member", { approved: false });
    const a = await invite(mgr.id, org.id, target.email);
    await p.query("UPDATE public.team_invitations SET expires_at = now() - interval '1 minute' WHERE id=$1", [a.invitation_id]);
    expect(await respond(target.id, a.invitation_id!, true)).toMatchObject({ ok: false, code: "expired" });
    const b = await invite(mgr.id, org.id, target.email);
    expect(b.invitation_id).not.toBe(a.invitation_id);
    const rev = await asUser<{ r: { ok: boolean } }>(p, mgr.id, "SELECT public.revoke_invitation($1) r", [b.invitation_id]);
    expect(rev[0].r.ok).toBe(true);
    expect(await respond(target.id, b.invitation_id!, true)).toMatchObject({ ok: false, code: "not_pending" });

    const mgrTarget = await newUser(p, "manager", { approved: true });
    const c = await invite(mgr.id, org.id, mgrTarget.email);
    expect(await respond(mgrTarget.id, c.invitation_id!, true)).toMatchObject({ ok: false, code: "not_a_member_account" });
    expect(await memberships(mgrTarget.id)).toEqual([]);
  });

  it("concurrent identical invitations leave one pending row", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    await Promise.all(Array.from({ length: 8 }, () => invite(mgr.id, org.id, "race@t.io")));
    expect((await p.query("SELECT count(*)::int n FROM public.team_invitations WHERE organization_id=$1 AND status='pending'", [org.id])).rows[0].n).toBe(1);
  });

  it("managers can no longer insert memberships directly", async () => {
    const org = await newOrg(p);
    const mgr = await newUser(p, "manager", { org: org.id });
    const target = await newUser(p, "member");
    expect(await code(asUser(p, mgr.id, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','approved')", [org.id, target.id]))).toBe("42501");
    expect(await memberships(target.id)).toEqual([]);
  });
});

suite("rate_limit_hit", () => {
  const hit = (k: string, limit: number, win = 60) =>
    asService<{ r: { allowed: boolean; retry_after_seconds: number } }>(p, "SELECT public.rate_limit_hit($1,$2,$3) r", [k, limit, win]).then((x) => x[0].r);

  it("allows up to the limit, then blocks with a retry time", async () => {
    const k = `t:${randomUUID()}`;
    for (let i = 0; i < 3; i++) expect((await hit(k, 3)).allowed).toBe(true);
    const blocked = await hit(k, 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retry_after_seconds).toBeGreaterThan(0);
  });

  it("keys are independent and a new window resets the count", async () => {
    const a = `t:${randomUUID()}`;
    await hit(a, 1);
    expect((await hit(a, 1)).allowed).toBe(false);
    expect((await hit(`t:${randomUUID()}`, 1)).allowed).toBe(true);
    await p.query("UPDATE public.rate_limits SET window_start = now() - interval '2 minutes' WHERE key=$1", [a]);
    expect((await hit(a, 1)).allowed).toBe(true);
  });

  it("is atomic under concurrency", async () => {
    const k = `t:${randomUUID()}`;
    const results = await Promise.all(Array.from({ length: 20 }, () => hit(k, 5)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  it("is closed to anonymous and signed-in callers and the table is unreadable", async () => {
    const u = await newUser(p, "member");
    expect(await code(asUser(p, u.id, "SELECT public.rate_limit_hit('x',1,1)"))).toBe("42501");
    expect(await code(asUser(p, null, "SELECT public.rate_limit_hit('x',1,1)", [], "anon"))).toBe("42501");
    expect(await code(asUser(p, u.id, "SELECT * FROM public.rate_limits"))).toBe("42501");
  });
});

suite("migration 00024 lifecycle", () => {
  it("applies twice, rolls back to the open state, and re-applies", async () => {
    const q = await hostedLike("life", false);
    await server.applyFile("life", UP);
    await server.applyFile("life", UP); // idempotent
    const org = randomUUID();
    await q.query("INSERT INTO public.organizations (id,name,slug,team_code) VALUES ($1,'T',$2,'LIFE12345')", [org, `s-${org}`]);
    const uid = randomUUID();
    await q.query("INSERT INTO auth.users (id,email) VALUES ($1,'l@t.io')", [uid]);

    expect(await code(asUser(q, null, "SELECT public.get_email_by_username('x')", [], "anon"))).toBe("42501");
    await server.applyFile("life", DOWN);
    expect((await asUser(q, null, "SELECT public.get_email_by_username('l') e", [], "anon"))).toHaveLength(1);
    expect((await q.query("SELECT to_regclass('public.team_invitations') t, to_regclass('public.rate_limits') r")).rows[0]).toEqual({ t: null, r: null });
    // 00023 insert rule is back: a user may add themselves as pending.
    expect(await code(asUser(q, uid, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','pending')", [org, uid]))).toBe("ok");
    // Existing rows were not touched.
    expect((await q.query("SELECT count(*)::int n FROM public.organizations")).rows[0].n).toBe(1);
    await server.applyFile("life", UP);
    expect(await code(asUser(q, null, "SELECT public.get_email_by_username('x')", [], "anon"))).toBe("42501");
  });

  it("refuses to apply without 00023", async () => {
    await server.createDatabase("early", "00022_attendance_write_lockdown.sql");
    await expect(server.applyFile("early", UP)).rejects.toThrow(/00023|is_super_admin/);
  });
});

suite("end-to-end workflow (real Postgres, no hosted Supabase)", () => {
  const cmd = (uid: string, op: string, org: string) =>
    asUser<{ r: { ok: boolean; code?: string; attendance?: { status?: string } } }>(
      p, uid, "SELECT public.attendance_command($1,$2,NULL,NULL,'api',NULL,NULL) r", [op, org],
    ).then((x) => x[0].r);

  it("super admin sets up a team, a manager is assigned, a member joins and works, other teams stay isolated", async () => {
    const sa = await newUser(p, "super_admin");
    const orgId = randomUUID();
    const teamCode = `W${orgId.slice(0, 7)}`.toUpperCase();
    await asUser(p, sa.id, "INSERT INTO public.organizations (id,name,slug,team_code,require_approval) VALUES ($1,'Flow',$2,$3,true)", [orgId, `f-${orgId}`, teamCode]);
    const other = await newOrg(p);
    const otherMgr = await newUser(p, "manager", { org: other.id });

    // Manager registers (pending), cannot manage anything until the super admin approves and assigns.
    const mgr = await newUser(p, "manager", { approved: false });
    expect(await invite(mgr.id, orgId, "x@t.io")).toMatchObject({ ok: false, code: "forbidden" });
    await asUser(p, sa.id, "UPDATE public.profiles SET approval_status='approved', is_pending_signup=false WHERE id=$1", [mgr.id]);
    await asUser(p, sa.id, "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [orgId, mgr.id]);
    expect(await invite(mgr.id, orgId, "x@t.io")).toMatchObject({ ok: true });

    // Member registers with the code (server path): pending, cannot clock in yet.
    const member = await newUser(p, "member", { approved: false });
    await asService(p, "SELECT public.join_org_by_team_code($1,$2)", [member.id, teamCode]);
    expect(await cmd(member.id, "clock_in", orgId)).toMatchObject({ ok: false });

    // Manager approves; the member works a shift.
    const mid = (await p.query("SELECT id FROM public.organization_members WHERE user_id=$1", [member.id])).rows[0].id;
    await asUser(p, mgr.id, "SELECT public.manager_set_member_approval($1,'approved')", [mid]);
    expect(await cmd(member.id, "clock_in", orgId)).toMatchObject({ ok: true });
    expect(await cmd(member.id, "clock_out", orgId)).toMatchObject({ ok: true });
    expect((await p.query("SELECT count(*)::int n FROM public.time_entries WHERE user_id=$1", [member.id])).rows[0].n).toBe(1);

    // Isolation: another team's manager sees none of it and cannot decide it; the super admin has no employee data.
    expect(await asUser(p, otherMgr.id, "SELECT id FROM public.time_entries WHERE user_id=$1", [member.id])).toEqual([]);
    expect(await asUser(p, otherMgr.id, "SELECT id FROM public.organization_members WHERE user_id=$1", [member.id])).toEqual([]);
    expect(await code(asUser(p, otherMgr.id, "SELECT public.manager_set_member_approval($1,'rejected')", [mid]))).not.toBe("ok");
    expect((await asUser(p, sa.id, "SELECT id FROM public.time_entries WHERE user_id=$1", [member.id])).length).toBe(0);
    // The member cannot promote themselves or clock in for another team.
    expect(await code(asUser(p, member.id, "UPDATE public.profiles SET role='super_admin' WHERE id=$1", [member.id]))).toBe("42501");
    expect(await cmd(member.id, "clock_in", other.id)).toMatchObject({ ok: false });
  });

  const invite = (uid: string, org: string, email: string) =>
    asUser<{ r: { ok: boolean; code?: string } }>(p, uid, "SELECT public.invite_member_by_email($1,$2) r", [org, email]).then((x) => x[0].r);
});

suite("invitations: already-approved members and managers", () => {
  const invite = (uid: string, org: string, email: string) =>
    asUser<{ r: { ok: boolean; invitation_id?: string } }>(p, uid, "SELECT public.invite_member_by_email($1,$2) r", [org, email]).then((x) => x[0].r);
  const respond = (uid: string, id: string, accept: boolean) =>
    asUser<{ r: { ok: boolean; code?: string } }>(p, uid, "SELECT public.respond_to_invitation($1,$2) r", [id, accept]).then((x) => x[0].r);

  it("a member already approved elsewhere sees the invitation, but accepting is refused and keeps it open", async () => {
    const a = await newOrg(p);
    const b = await newOrg(p);
    const mgrB = await newUser(p, "manager", { org: b.id });
    const member = await newUser(p, "member", { org: a.id, approved: true });
    const inv = await invite(mgrB.id, b.id, member.email);
    expect((await asUser(p, member.id, "SELECT * FROM public.list_my_invitations()"))).toHaveLength(1);
    expect(await respond(member.id, inv.invitation_id!, true)).toMatchObject({ ok: false, code: "already_in_team" });
    expect((await memberships(member.id)).map((m) => m.organization_id)).toEqual([a.id]);
    expect(await respond(member.id, inv.invitation_id!, false)).toMatchObject({ ok: true, status: "declined" });
  });

  it("a member pending in another team can accept and becomes approved in the inviting one", async () => {
    const a = await newOrg(p);
    const b = await newOrg(p);
    const mgrB = await newUser(p, "manager", { org: b.id });
    const member = await newUser(p, "member", { org: a.id, approved: false });
    const inv = await invite(mgrB.id, b.id, member.email);
    expect(await respond(member.id, inv.invitation_id!, true)).toMatchObject({ ok: true });
    expect(await profile(member.id)).toMatchObject({ approval_status: "approved" });
  });

  it("managers and super admins never see employee invitations", async () => {
    const b = await newOrg(p);
    const mgrB = await newUser(p, "manager", { org: b.id });
    const otherMgr = await newUser(p, "manager", { approved: true });
    await invite(mgrB.id, b.id, otherMgr.email);
    expect(await asUser(p, otherMgr.id, "SELECT * FROM public.list_my_invitations()")).toEqual([]);
  });

  it("an unconfirmed address never sees invitations", async () => {
    const b = await newOrg(p);
    const mgrB = await newUser(p, "manager", { org: b.id });
    const u = await newUser(p, "member", { approved: false, confirmed: false });
    await invite(mgrB.id, b.id, u.email);
    expect(await asUser(p, u.id, "SELECT * FROM public.list_my_invitations()")).toEqual([]);
  });

  it("managers of the team see sent, accepted and revoked invitations; nobody else does", async () => {
    const b = await newOrg(p);
    const mgrB = await newUser(p, "manager", { org: b.id });
    const outsider = await newUser(p, "manager", { org: (await newOrg(p)).id });
    const u = await newUser(p, "member", { approved: false });
    const i1 = await invite(mgrB.id, b.id, u.email);
    const i2 = await invite(mgrB.id, b.id, "second@t.io");
    await respond(u.id, i1.invitation_id!, true);
    await asUser(p, mgrB.id, "SELECT public.revoke_invitation($1)", [i2.invitation_id]);
    const seen = await asUser<{ status: string }>(p, mgrB.id, "SELECT status FROM public.list_org_invitations($1)", [b.id]);
    expect(seen.map((r) => r.status).sort()).toEqual(["accepted", "revoked"]);
    expect(await asUser(p, outsider.id, "SELECT * FROM public.list_org_invitations($1)", [b.id])).toEqual([]);
  });
});

suite("clean install (no hosted drift fixture)", () => {
  it("00013's recursive policy is replaced, so membership queries work from a plain install", async () => {
    await server.createDatabase("clean", "00023_security_cleanup.sql");
    const q = server.pool("clean");
    const before = await q.query("SELECT 1 FROM pg_policies WHERE tablename='organization_members' AND qual LIKE '%organization_members caller%'");
    expect(before.rowCount).toBe(1);
    await server.applyFile("clean", UP);
    const org = await newOrg(q);
    const mgr = await newUser(q, "manager", { org: org.id });
    const member = await newUser(q, "member", { org: org.id, approved: true });
    expect((await asUser(q, mgr.id, "SELECT user_id FROM public.organization_members WHERE organization_id=$1", [org.id])).length).toBe(2);
    expect((await asUser(q, member.id, "SELECT user_id FROM public.organization_members")).length).toBeGreaterThan(0);
    expect(await asUser(q, null, "SELECT user_id FROM public.organization_members", [], "anon")).toEqual([]);
    // Managers can still decide on members through the table.
    const pend = await newUser(q, "member", { org: org.id, approved: false });
    expect(await asUser(q, mgr.id, "UPDATE public.organization_members SET approval_status='approved' WHERE user_id=$1 RETURNING id", [pend.id])).toHaveLength(1);
    await server.applyFile("clean", UP); // twice
    await server.applyFile("clean", DOWN);
    expect((await asUser(q, mgr.id, "SELECT user_id FROM public.organization_members WHERE organization_id=$1", [org.id])).length).toBe(3);
  });
});

suite("does not depend on the profile-sync trigger (hosted may lack it)", () => {
  it("join and invitation accept still set the profile when the trigger is absent", async () => {
    const q = await hostedLike("notrigger", true);
    await q.query("DROP TRIGGER sync_member_profile_approval ON public.organization_members");
    const open = await newOrg(q, false);
    const u = await newUser(q, "member", { approved: false });
    await asService(q, "SELECT public.join_org_by_team_code($1,$2)", [u.id, open.teamCode]);
    expect((await q.query("SELECT approval_status, is_pending_signup FROM public.profiles WHERE id=$1", [u.id])).rows[0]).toEqual({ approval_status: "approved", is_pending_signup: false });

    const org = await newOrg(q, true);
    const mgr = await newUser(q, "manager", { org: org.id });
    const v = await newUser(q, "member", { approved: false });
    const inv = (await asUser<{ r: { invitation_id: string } }>(q, mgr.id, "SELECT public.invite_member_by_email($1,$2) r", [org.id, v.email]))[0].r;
    await asUser(q, v.id, "SELECT public.respond_to_invitation($1,true)", [inv.invitation_id]);
    expect((await q.query("SELECT approval_status, is_pending_signup FROM public.profiles WHERE id=$1", [v.id])).rows[0]).toEqual({ approval_status: "approved", is_pending_signup: false });

    const w = await newUser(q, "member", { approved: false });
    await asService(q, "SELECT public.join_org_by_team_code($1,$2)", [w.id, org.teamCode]);
    expect((await q.query("SELECT approval_status, is_pending_signup FROM public.profiles WHERE id=$1", [w.id])).rows[0]).toEqual({ approval_status: "pending", is_pending_signup: true });
  });
});
