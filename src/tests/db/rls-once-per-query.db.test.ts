import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;
const file = (p: string) => path.resolve(__dirname, "../../../supabase", p);
const MIGRATION = file("migrations/00038_rls_once_per_query.sql");
const ROLLBACK = file("rollbacks/00038_rls_once_per_query.down.sql");
const TABLES = ["time_entries", "work_sessions", "activity_events"] as const;

let server: TestServer;
let pool: Pool;
let orgA: string, orgB: string;
/** Everyone whose access is compared, by a readable name. */
const people: Record<string, string> = {};

async function newTeam() {
  const id = randomUUID();
  await pool.query("INSERT INTO public.organizations (id,name,slug,team_code) VALUES ($1,'T',$2,$3)", [id, `s-${id}`, `TRACK-${id.slice(0, 8)}`]);
  return id;
}
async function join(org: string, id: string, role: string, membership: string) {
  await pool.query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4)", [org, id, role, membership]);
}
async function person(name: string, account: { role?: string; status?: string } = {}) {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role=$2::public.user_role, approval_status=$3, is_pending_signup=false WHERE id=$1", [id, account.role ?? "member", account.status ?? "approved"]);
  people[name] = id;
  return id;
}
/** One finished shift, its entry and one activity row, as recorded by the server. */
async function work(org: string, user: string) {
  const { rows: [s] } = await pool.query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at,ended_at) VALUES ($1,$2,'completed',now()-interval '2 hours',now()-interval '1 hour') RETURNING id", [org, user]);
  await pool.query("INSERT INTO public.time_entries (organization_id,user_id,session_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,$3,'automatic','approved',now()-interval '2 hours',now()-interval '1 hour',3600)", [org, user, s.id]);
  await pool.query("INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual','pending',now()-interval '4 hours',now()-interval '3 hours',3600)", [org, user]);
  await pool.query("INSERT INTO public.activity_events (organization_id,user_id,session_id,event_type,window_title,recorded_at) VALUES ($1,$2,$3,'active_tick','private title',now())", [org, user, s.id]);
}

const INSERTS = {
  time_entries: "(organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual','pending',now()-interval '1 hour',now(),3600)",
  work_sessions: "(organization_id,user_id,status,started_at) VALUES ($1,$2,'active',now())",
  activity_events: "(organization_id,user_id,event_type,recorded_at) VALUES ($1,$2,'active_tick',now())",
};
const UPDATES = { time_entries: "description='x'", work_sessions: "status='completed'", activity_events: "window_title='x'" };

/** What one person can do with one table: the exact rows, or the refusal. Nothing is kept. */
async function access(uid: string | null, role: "authenticated" | "anon") {
  const c = await pool.connect();
  const out: Record<string, unknown> = {};
  try {
    await c.query("BEGIN");
    await c.query(`SET LOCAL ROLE ${role}`);
    await c.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
    const attempt = async (name: string, sql: string, params: unknown[] = [], rowsMatter = true) => {
      await c.query("SAVEPOINT s");
      try {
        const { rows } = await c.query(sql, params);
        out[name] = rowsMatter ? rows.map((r) => r.id).sort() : rows.length;
      } catch (e) {
        out[name] = (e as { code?: string }).code;
      }
      await c.query("ROLLBACK TO SAVEPOINT s");
    };
    for (const t of TABLES) {
      await attempt(`${t} select`, `SELECT id FROM public.${t}`);
      await attempt(`${t} update`, `UPDATE public.${t} SET ${UPDATES[t]} RETURNING id`);
      await attempt(`${t} delete`, `DELETE FROM public.${t} RETURNING id`);
      for (const [where, org] of [["A", orgA], ["B", orgB]]) {
        await attempt(`${t} insert own in ${where}`, `INSERT INTO public.${t} ${INSERTS[t]} RETURNING id`, [org, uid], false);
        await attempt(`${t} insert for another in ${where}`, `INSERT INTO public.${t} ${INSERTS[t]} RETURNING id`, [org, people.member], false);
      }
    }
  } finally {
    await c.query("ROLLBACK").catch(() => {});
    c.release();
  }
  return out;
}
async function everyone() {
  const all: Record<string, unknown> = { anon: await access(null, "anon"), "no user id": await access(null, "authenticated") };
  for (const [name, id] of Object.entries(people)) all[name] = await access(id, "authenticated");
  return all as Record<string, Record<string, unknown>>;
}
const rules = async () =>
  (await pool.query("SELECT tablename, policyname, cmd, permissive, roles::text, qual, with_check FROM pg_policies WHERE schemaname='public' ORDER BY 1,2")).rows;
const functions = async () =>
  (await pool.query("SELECT p.oid::regprocedure::text f, md5(pg_get_functiondef(p.oid)) h, p.proacl::text FROM pg_proc p WHERE pronamespace='public'::regnamespace AND prokind='f' ORDER BY 1")).rows;

let before: Awaited<ReturnType<typeof everyone>>;
let after: typeof before;
let rulesBefore: Awaited<ReturnType<typeof rules>>;
let functionsBefore: Awaited<ReturnType<typeof functions>>;

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  // Without 00037, as on the hosted project.
  await server.createDatabase("app", "00036_zzz");
  pool = server.pool("app");
  orgA = await newTeam();
  orgB = await newTeam();
  const mgr = { role: "manager" };
  await join(orgA, await person("manager", mgr), "manager", "approved");
  await join(orgB, await person("manager of B", mgr), "manager", "approved");
  const both = await person("manager of both", mgr);
  await join(orgA, both, "manager", "approved");
  await join(orgB, both, "manager", "approved");
  const mixed = await person("approved in A, waiting in B", mgr);
  await join(orgA, mixed, "manager", "approved");
  await join(orgB, mixed, "manager", "pending");
  await join(orgA, await person("rejected manager", { role: "manager", status: "rejected" }), "manager", "approved");
  await join(orgA, await person("pending manager", { role: "manager", status: "pending" }), "manager", "approved");
  await join(orgA, await person("member"), "member", "approved");
  await join(orgA, await person("teammate"), "member", "approved");
  await join(orgA, await person("pending member", { status: "pending" }), "member", "pending");
  await join(orgA, await person("rejected member", { status: "rejected" }), "member", "rejected");
  await join(orgB, await person("member of B"), "member", "approved");
  await join(orgA, await person("super admin", { role: "super_admin" }), "super_admin", "approved");
  await person("outsider");
  for (const name of ["manager", "manager of both", "rejected manager", "member", "teammate", "pending member", "rejected member"]) await work(orgA, people[name]);
  for (const name of ["manager of B", "member of B", "manager of both"]) await work(orgB, people[name]);
  // Someone who left: their rows stay, their access does not.
  await work(orgA, people.outsider);

  before = await everyone();
  rulesBefore = await rules();
  functionsBefore = await functions();
  await server.applyFile("app", MIGRATION);
  after = await everyone();
}, 120_000);
afterAll(() => server?.stop());

suite("read rules once per query (00038, real PostgreSQL)", () => {
  it("everybody can read, add, change and delete exactly what they could before", () => {
    expect(Object.keys(after)).toHaveLength(Object.keys(people).length + 2);
    for (const name of Object.keys(before)) expect(after[name], name).toEqual(before[name]);
  });

  it("the rules themselves hold: own rows, own teams, nothing else", async () => {
    for (const t of TABLES) {
      const seen = async (name: string) => {
        const ids = after[name][`${t} select`] as string[];
        const { rows } = await pool.query(`SELECT organization_id org, user_id uid FROM public.${t} WHERE id = ANY($1::uuid[])`, [ids]);
        return rows as { org: string; uid: string }[];
      };
      const total = async (org: string) => (await pool.query(`SELECT count(*)::int n FROM public.${t} WHERE organization_id=$1`, [org])).rows[0].n;

      for (const name of ["manager", "approved in A, waiting in B"]) {
        const rows = await seen(name);
        expect(rows, `${name} ${t}`).toHaveLength(await total(orgA));
        expect(rows.every((r) => r.org === orgA), `${name} ${t}`).toBe(true);
      }
      expect((await seen("manager of B")).every((r) => r.org === orgB)).toBe(true);
      expect(await seen("manager of both")).toHaveLength((await total(orgA)) + (await total(orgB)));

      for (const name of ["member", "rejected manager", "pending member"]) {
        const rows = await seen(name);
        expect(rows.length, `${name} ${t}`).toBeGreaterThan(0);
        expect(rows.every((r) => r.uid === people[name]), `${name} ${t}`).toBe(true);
      }
      for (const name of ["super admin", "outsider", "no user id"]) expect(await seen(name), `${name} ${t}`).toHaveLength(0);
      const anon = after.anon[`${t} select`];
      expect(anon === "42501" || (anon as string[]).length === 0, `anon ${t}`).toBe(true);
    }
  });

  it("nobody adds rows for another person, or in a team they are not in", () => {
    for (const [name, can] of Object.entries(after)) {
      for (const t of TABLES) {
        if (name !== "member") expect(can[`${t} insert for another in A`], `${name} ${t}`).toBe("42501");
        expect(can[`${t} insert for another in B`], `${name} ${t}`).toBe("42501");
      }
    }
    for (const name of ["member", "outsider", "anon", "manager"]) {
      for (const t of TABLES) expect(after[name][`${t} insert own in B`], `${name} ${t}`).toBe("42501");
    }
  });

  it("changes only the three read rules, and no function or grant (00036 stays)", async () => {
    const now = await rules();
    const changed = now.filter((r, i) => JSON.stringify(r) !== JSON.stringify(rulesBefore[i]));
    expect(now).toHaveLength(rulesBefore.length);
    expect(changed.map((r) => `${r.tablename} ${r.cmd}`)).toEqual(["activity_events SELECT", "time_entries SELECT", "work_sessions SELECT"]);
    expect(await functions()).toEqual(functionsBefore);
  });

  it("a removed membership or a rejected manager account takes effect on the next query", async () => {
    const id = await person("temporary manager", { role: "manager" });
    await join(orgA, id, "manager", "approved");
    const rows = async () => (await asUser(pool, id, "SELECT 1 FROM public.time_entries")).length;
    expect(await rows()).toBeGreaterThan(0);
    await pool.query("UPDATE public.profiles SET approval_status='rejected' WHERE id=$1", [id]);
    expect(await rows()).toBe(0);
    await pool.query("UPDATE public.profiles SET approval_status='approved' WHERE id=$1", [id]);
    expect(await rows()).toBeGreaterThan(0);
    await pool.query("DELETE FROM public.organization_members WHERE user_id=$1", [id]);
    expect(await rows()).toBe(0);
    delete people["temporary manager"];
  });

  it("the plan no longer calls a function for each row", async () => {
    for (const t of TABLES) {
      const plan = JSON.stringify(await asUser(pool, people.manager, `EXPLAIN (VERBOSE) SELECT id FROM public.${t}`));
      expect(plan, t).not.toContain("is_org_member");
      expect(plan, t).toContain("hashed SubPlan");
    }
  });

  it("runs twice, and undoes to exactly the rules before it", async () => {
    await server.applyFile("app", MIGRATION);
    await server.applyFile("app", ROLLBACK);
    expect(await rules()).toEqual(rulesBefore);
    expect(await everyone()).toEqual(before);
    await server.applyFile("app", MIGRATION);
    expect(await everyone()).toEqual(before);
  });
});
