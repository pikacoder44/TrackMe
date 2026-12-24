import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasPostgres, startServer, type TestServer } from "./harness";

const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;
const file = (p: string) => path.resolve(__dirname, "../../../supabase", p);
let server: TestServer;
beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
}, 120_000);
afterAll(() => server?.stop());

suite("query indexes (00037, real PostgreSQL)", () => {
  // The app's filters, so an index that no longer matches a query is noticed.
  const ID = "'11111111-1111-4111-8111-111111111111'";
  it.each([
    ["work_sessions_user_started_idx", `work_sessions WHERE user_id=${ID} AND started_at > now() - interval '14 days' ORDER BY started_at DESC`],
    ["work_sessions_org_started_idx", `work_sessions WHERE organization_id=${ID} AND started_at > now() - interval '30 days'`],
    ["work_sessions_org_open_idx", `work_sessions WHERE organization_id=${ID} AND status IN ('active','paused')`],
    ["time_entries_user_started_idx", `time_entries WHERE user_id=${ID} ORDER BY started_at DESC, id`],
    ["time_entries_org_started_idx", `time_entries WHERE organization_id=${ID} AND started_at >= now() - interval '30 days' AND started_at < now()`],
    ["time_entries_org_waiting_idx", `time_entries WHERE organization_id=${ID} AND entry_type='manual' AND approval_status='pending' ORDER BY started_at DESC`],
  ])("%s serves its query", async (index, query) => {
    const c = await server.pool("app").connect();
    try {
      await c.query("BEGIN; SET LOCAL enable_seqscan=off");
      const plan = (await c.query(`EXPLAIN SELECT * FROM public.${query}`)).rows.map((r) => r["QUERY PLAN"]).join("\n");
      expect(plan).toContain(index);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
  it("runs twice, and undoes cleanly", async () => {
    const count = async () => (await server.pool("app").query("SELECT count(*)::int n FROM pg_indexes WHERE indexname ~ '^(work_sessions|time_entries)_(user|org)_'")).rows[0].n;
    expect(await count()).toBe(6);
    await server.applyFile("app", file("migrations/00037_query_indexes.sql"));
    expect(await count()).toBe(6);
    await server.applyFile("app", file("rollbacks/00037_query_indexes.down.sql"));
    expect(await count()).toBe(0);
    await server.applyFile("app", file("migrations/00037_query_indexes.sql"));
    expect(await count()).toBe(6);
  });
});
