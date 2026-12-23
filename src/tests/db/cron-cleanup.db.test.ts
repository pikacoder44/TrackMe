import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasPostgres, startServer, type TestServer } from "./harness";

// Migration 00031 on a stand-in for pg_cron's two tables (plain PostgreSQL has no
// pg_cron), so the job's real SQL is what runs here.
const suite = hasPostgres || process.env.TRACKME_REQUIRE_DB === "1" ? describe : describe.skip;
const root = path.join(__dirname, "../../../supabase");
const MIGRATION = path.join(root, "migrations/00031_cron_history_cleanup.sql");
const ROLLBACK = path.join(root, "rollbacks/00031_cron_history_cleanup.down.sql");
const CLEANUP = "trackme-clean-cron-history";
const FAKE_CRON = `
  CREATE SCHEMA cron;
  CREATE TABLE cron.job (jobid serial PRIMARY KEY, jobname text, username text NOT NULL DEFAULT current_user,
    schedule text, command text, UNIQUE (jobname, username));
  CREATE TABLE cron.job_run_details (jobid int, label text, status text, start_time timestamptz, end_time timestamptz);
  CREATE FUNCTION cron.schedule(text, text, text) RETURNS int LANGUAGE sql AS
    'INSERT INTO cron.job (jobname, schedule, command) VALUES ($1, $2, $3)
     ON CONFLICT (jobname, username) DO UPDATE SET schedule = excluded.schedule, command = excluded.command
     RETURNING jobid';
  CREATE FUNCTION cron.unschedule(bigint) RETURNS boolean LANGUAGE sql AS
    'DELETE FROM cron.job WHERE jobid = $1 RETURNING true';`;

let server: TestServer;
let pool: Pool;
beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("cron_app");
  pool = server.pool("cron_app");
  await pool.query(FAKE_CRON);
}, 120_000);
afterAll(() => server?.stop());

const jobs = async () => (await pool.query("SELECT jobid, jobname, username FROM cron.job ORDER BY jobid")).rows;
const history = async () => (await pool.query("SELECT label FROM cron.job_run_details ORDER BY label")).rows.map((r) => r.label);

suite("cron history clean-up (00031)", () => {
  it("removes only TrackMe's own history older than 30 days, and survives re-runs and undo", async () => {
    // Other people's jobs: another name, a look-alike, no name, and a TrackMe name under another database user.
    await pool.query(`INSERT INTO cron.job (jobname, username) VALUES
      ('trackme-close-due-shifts', current_user), ('nightly-report', current_user),
      ('trackme-close-due-shifts-v2', current_user), (NULL, current_user), ('trackme-close-due-shifts', 'someone_else')`);
    await server.applyFile("cron_app", MIGRATION);
    const installed = await jobs();
    await server.applyFile("cron_app", MIGRATION);
    expect(await jobs()).toEqual(installed); // same job, same id: its history stays attached
    const command = (await pool.query("SELECT command FROM cron.job WHERE jobname=$1", [CLEANUP])).rows[0].command;

    const client = await pool.connect();
    try {
      await client.query("BEGIN"); // one now() for the rows and the job, so the boundary is exact
      await client.query(`INSERT INTO cron.job_run_details (jobid, label, status, start_time, end_time)
        SELECT j.jobid, concat_ws(' ', j.username = current_user, coalesce(j.jobname, 'unnamed'), a.label), a.status,
               now() - a.started, now() - a.ended
        FROM cron.job j CROSS JOIN (VALUES
          ('old', 'succeeded', interval '31 days', interval '31 days'),
          ('just over', 'failed', interval '30 days 1 second', interval '30 days 1 second'),
          ('exactly 30 days', 'succeeded', interval '30 days', interval '30 days'),
          ('recent', 'succeeded', interval '1 day', interval '1 day'),
          ('crashed long ago', 'running', interval '40 days', NULL::interval),
          ('running now', 'running', interval '0', NULL),
          ('never started', 'starting', NULL, NULL),
          ('long run, ended lately', 'succeeded', interval '40 days', interval '1 day')
        ) a(label, status, started, ended)`);
      const before = (await client.query("SELECT label FROM cron.job_run_details ORDER BY label")).rows.map((r) => r.label as string);
      const gone = ["trackme-close-due-shifts", CLEANUP].flatMap((job) => ["old", "just over", "crashed long ago"].map((a) => `t ${job} ${a}`));
      expect((await client.query(command)).rowCount).toBe(gone.length);
      const after = (await client.query("SELECT label FROM cron.job_run_details ORDER BY label")).rows.map((r) => r.label);
      expect(after).toEqual(before.filter((label) => !gone.includes(label)));
      expect((await client.query(command)).rowCount).toBe(0);
      await client.query("COMMIT");
    } finally {
      client.release();
    }

    const kept = await history();
    await server.applyFile("cron_app", ROLLBACK);
    await server.applyFile("cron_app", ROLLBACK);
    expect(await jobs()).toEqual(installed.filter((j) => j.jobname !== CLEANUP));
    expect(await history()).toEqual(kept);
  });
});
