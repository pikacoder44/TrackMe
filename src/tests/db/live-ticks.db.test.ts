import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;

let server: TestServer;
let pool: Pool;
const ORG = randomUUID();
const OTHER = randomUUID();

async function addUser(org: string, role: "member" | "manager" = "member") {
  const id = randomUUID();
  await pool.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, `${id}@t.io`]);
  await pool.query("UPDATE public.profiles SET role = $2::public.user_role, approval_status = 'approved', is_pending_signup = false WHERE id = $1", [id, role]);
  await pool.query(
    "INSERT INTO public.organization_members (organization_id, user_id, role, approval_status) VALUES ($1,$2,$3::public.user_role,'approved')",
    [org, id, role],
  );
  return id;
}
const tick = (org: string, uid: string, secondsAgo: number, type = "active_tick", app = "App") =>
  pool.query(
    `INSERT INTO public.activity_events (organization_id, user_id, event_type, app_name, window_title, recorded_at, idempotency_key)
     VALUES ($1,$2,$3,$4,$5, now() - ($6 || ' seconds')::interval, $7)`,
    [org, uid, type, app, `${app} title`, String(secondsAgo), randomUUID()],
  );
const latest = (uid: string, org = ORG) =>
  asUser<{ user_id: string; event_type: string; app_name: string }>(
    pool, uid, "SELECT * FROM public.latest_activity_ticks($1, now() - interval '15 minutes')", [org],
  );

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
  for (const id of [ORG, OTHER]) await pool.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'T',$2)", [id, `s-${id}`]);
}, 120_000);
afterAll(() => server?.stop());

suite("00026 latest_activity_ticks (real PostgreSQL)", () => {
  it("returns one newest tick per member, even when one member floods", async () => {
    const mgr = await addUser(ORG, "manager");
    const busy = await addUser(ORG);
    const quiet = await addUser(ORG);
    for (let i = 1; i <= 300; i++) await tick(ORG, busy, i % 100, "active_tick", "Slack");
    await tick(ORG, busy, 0, "idle_tick", "Slack");
    await tick(ORG, quiet, 100, "active_tick", "GitHub");
    await tick(ORG, quiet, 400, "active_tick", "Old");
    const rows = await latest(mgr);
    expect(rows.filter((r) => r.user_id === busy)).toHaveLength(1);
    expect(rows.find((r) => r.user_id === busy)?.event_type).toBe("idle_tick");
    expect(rows.find((r) => r.user_id === quiet)).toMatchObject({ app_name: "GitHub" });
  });

  it("skips old rows, non-tick events and ticks stamped in the future", async () => {
    const mgr = await addUser(ORG, "manager");
    const emp = await addUser(ORG);
    await tick(ORG, emp, 3600);
    await tick(ORG, emp, 10, "break_start").catch(() => {});
    await tick(ORG, emp, -7200);
    expect((await latest(mgr)).find((r) => r.user_id === emp)).toBeUndefined();
  });

  it("never returns another workspace to a manager, and a member sees only their own", async () => {
    const mgrA = await addUser(ORG, "manager");
    const empB = await addUser(OTHER);
    await tick(OTHER, empB, 5);
    expect((await latest(mgrA, OTHER)).filter((r) => r.user_id === empB)).toHaveLength(0);
    const empA = await addUser(ORG);
    const peer = await addUser(ORG);
    await tick(ORG, empA, 5);
    await tick(ORG, peer, 5);
    const own = await latest(empA);
    expect(own.map((r) => r.user_id)).toEqual([empA]);
  });

  it("is closed to anonymous callers and does not run as the owner", async () => {
    await expect(asUser(pool, null, "SELECT * FROM public.latest_activity_ticks($1, now())", [ORG], "anon")).rejects.toMatchObject({ code: "42501" });
    const fn = await pool.query("SELECT prosecdef FROM pg_proc WHERE proname='latest_activity_ticks'");
    expect(fn.rows[0].prosecdef).toBe(false);
  });

  it("rolls back cleanly", async () => {
    await server.createDatabase("rb");
    await server.applyFile("rb", path.join(__dirname, "../../../supabase/rollbacks/00026_latest_activity_ticks.down.sql"));
    const r = await server.pool("rb").query("SELECT count(*)::int AS n FROM pg_proc WHERE proname='latest_activity_ticks'");
    expect(r.rows[0].n).toBe(0);
  });
});
