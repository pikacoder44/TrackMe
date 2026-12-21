import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, hasPostgres, startServer, type TestServer } from "./harness";

// Real PostgreSQL (locks, RLS, grants, transactions). Skips only when no
// Postgres binary exists and TRACKME_REQUIRE_DB is not set (CI sets it).
const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;

let server: TestServer;
let pool: Pool;

const ORG = randomUUID();
const OTHER_ORG = randomUUID();
const user = () => randomUUID();

async function addUser(
  id: string,
  opts: { org?: string; role?: string; approved?: boolean; profileRole?: string; pendingSignup?: boolean } = {},
) {
  const org = opts.org ?? ORG;
  const approved = opts.approved ?? true;
  await pool.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, `${id}@t.io`]);
  await pool.query(
    `UPDATE public.profiles SET role = $2::public.user_role, approval_status = $3::public.approval_status,
       is_pending_signup = $4 WHERE id = $1`,
    [id, opts.profileRole ?? opts.role ?? "member", approved ? "approved" : "pending", opts.pendingSignup ?? false],
  );
  await pool.query(
    `INSERT INTO public.organization_members (organization_id, user_id, role, approval_status)
     VALUES ($1, $2, $3::public.user_role, $4::public.approval_status)`,
    [org, id, opts.role ?? "member", approved ? "approved" : "pending"],
  );
}

const cmd = (
  uid: string,
  op: string,
  extra: { session?: string | null; key?: string | null; org?: string | null; source?: string; project?: string | null; notes?: string | null } = {},
) =>
  asUser<{ r: Result }>(
    pool,
    uid,
    "SELECT public.attendance_command($1, $2, $3, $4, $5, $6, $7) AS r",
    [
      op,
      "org" in extra ? extra.org : ORG,
      extra.session ?? null,
      extra.key ?? null,
      extra.source ?? "api",
      extra.project ?? null,
      extra.notes ?? null,
    ],
  ).then((rows) => rows[0].r);

interface Result {
  ok: boolean;
  code?: string;
  outcome?: string;
  replayed?: boolean;
  attendance: { state: string; revision: number; asOf: string; session: null | { sessionId: string; status: string; breakSeconds: number; stale: boolean; startedAt: string } };
  completed?: { sessionId: string; timeEntryId: string; durationSeconds: number; breakSeconds: number; flagReason: string | null };
}

const count = async (sql: string, params: unknown[] = []) =>
  Number((await pool.query(sql, params)).rows[0].n);

beforeAll(async () => {
  if (!hasPostgres) return;
  server = await startServer();
  await server.createDatabase("app");
  pool = server.pool("app");
  for (const [id, name] of [[ORG, "Team A"], [OTHER_ORG, "Team B"]]) {
    await pool.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1, $2, $3)", [id, name, `s-${id}`]);
  }
}, 120_000);
afterAll(() => server?.stop());

suite("attendance commands (real PostgreSQL)", () => {
  it("clocks in, records an audit row, and repeats are no-ops", async () => {
    const u = user();
    await addUser(u);
    const first = await cmd(u, "clock_in", { source: "dashboard" });
    expect(first).toMatchObject({ ok: true, outcome: "applied", attendance: { state: "clocked_in" } });
    expect(first.attendance.revision).toBe(1);
    const again = await cmd(u, "clock_in");
    expect(again.outcome).toBe("noop");
    expect(again.attendance.session!.sessionId).toBe(first.attendance.session!.sessionId);
    expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(1);
    const audit = await pool.query("SELECT operation, source, outcome FROM public.attendance_audit WHERE user_id = $1 ORDER BY id", [u]);
    expect(audit.rows).toEqual([
      { operation: "clock_in", source: "dashboard", outcome: "applied" },
      { operation: "clock_in", source: "api", outcome: "noop" },
    ]);
  });

  it("60 concurrent clock-ins from two clients create exactly one session", async () => {
    const u = user();
    await addUser(u);
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) => cmd(u, "clock_in", { key: i % 2 ? randomUUID() : null, source: i % 2 ? "extension" : "dashboard" })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(new Set(results.map((r) => r.attendance.session!.sessionId)).size).toBe(1);
    expect(results.filter((r) => r.outcome === "applied")).toHaveLength(1);
    expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(1);
  });

  it("never closes an existing session when clocking in again", async () => {
    const u = user();
    await addUser(u);
    const a = await cmd(u, "clock_in");
    await cmd(u, "clock_in");
    const rows = await pool.query("SELECT status, ended_at FROM public.work_sessions WHERE id = $1", [a.attendance.session!.sessionId]);
    expect(rows.rows[0]).toEqual({ status: "active", ended_at: null });
    expect(await count("SELECT count(*) n FROM public.time_entries WHERE user_id = $1", [u])).toBe(0);
  });

  it("the database refuses a second open session even for writers that skip the functions", async () => {
    const u = user();
    await addUser(u);
    await cmd(u, "clock_in");
    await expect(
      pool.query("INSERT INTO public.work_sessions (organization_id, user_id, status) VALUES ($1, $2, 'active')", [ORG, u]),
    ).rejects.toMatchObject({ code: "23505" });
  });

  describe("idempotency", () => {
    it("replays the original result for the same key and operation", async () => {
      const u = user();
      await addUser(u);
      const key = randomUUID();
      const first = await cmd(u, "clock_in", { key });
      await cmd(u, "break_start");
      const replay = await cmd(u, "clock_in", { key });
      expect(replay).toMatchObject({ ok: true, replayed: true, outcome: "applied" });
      expect(replay.attendance.state).toBe(first.attendance.state); // original answer, not current state
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(1);
    });

    it("concurrent requests with one key apply once", async () => {
      const u = user();
      await addUser(u);
      const key = randomUUID();
      const rs = await Promise.all(Array.from({ length: 20 }, () => cmd(u, "clock_in", { key })));
      expect(rs.filter((r) => !r.replayed)).toHaveLength(1);
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(1);
    });

    it("rejects a key reused for another operation or session", async () => {
      const u = user();
      await addUser(u);
      const key = randomUUID();
      await cmd(u, "clock_in", { key });
      expect(await cmd(u, "clock_out", { key })).toMatchObject({ ok: false, code: "idempotency_conflict" });
      expect(await cmd(u, "clock_in", { key, session: randomUUID() })).toMatchObject({ ok: false, code: "idempotency_conflict" });
      expect(await count("SELECT count(*) n FROM public.time_entries WHERE user_id = $1", [u])).toBe(0);
    });

    it("keys are per user", async () => {
      const [a, b] = [user(), user()];
      await addUser(a);
      await addUser(b);
      const key = randomUUID();
      await cmd(a, "clock_in", { key });
      expect((await cmd(b, "clock_in", { key })).replayed).toBe(false);
    });

    it("an expired retry never creates a new shift, redoes a break, or closes a newer shift", async () => {
      const u = user();
      await addUser(u);
      const expire = () =>
        pool.query("UPDATE public.attendance_commands SET created_at = now() - interval '8 days' WHERE user_id = $1", [u]);
      const inKey = randomUUID();
      const inRes = await cmd(u, "clock_in", { key: inKey });
      const sid = inRes.attendance.session!.sessionId;
      await expire();
      // Still clocked in: the late retry is refused, state untouched.
      expect(await cmd(u, "clock_in", { key: inKey })).toMatchObject({ ok: false, code: "idempotency_expired" });
      // Clocked out: the same late retry must not start a new shift.
      const outKey = randomUUID();
      const out = await cmd(u, "clock_out", { key: outKey, session: sid });
      await expire();
      expect(await cmd(u, "clock_in", { key: inKey })).toMatchObject({ ok: false, code: "idempotency_expired" });
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(1);
      // An intentional new clock-in uses a new key and works.
      expect((await cmd(u, "clock_in", { key: randomUUID() })).outcome).toBe("applied");
      // A late clock-out retry addressed by session id is answered from durable data.
      const retry = await cmd(u, "clock_out", { key: outKey, session: sid });
      expect(retry).toMatchObject({ ok: true, outcome: "noop" });
      expect(retry.completed!.timeEntryId).toBe(out.completed!.timeEntryId);
      expect(retry.attendance.state).toBe("clocked_in"); // the newer shift is untouched
      // A late clock-out without a session id could hit a newer shift: refused.
      await expire();
      expect(await cmd(u, "clock_out", { key: outKey })).toMatchObject({ ok: false, code: "idempotency_expired" });
      expect(await count("SELECT count(*) n FROM public.time_entries WHERE user_id = $1", [u])).toBe(1);
    });

    it("an expired break key cannot start another break", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      const key = randomUUID();
      await cmd(u, "break_start", { key });
      await cmd(u, "break_end");
      await pool.query("UPDATE public.attendance_commands SET created_at = now() - interval '8 days' WHERE user_id = $1", [u]);
      expect(await cmd(u, "break_start", { key })).toMatchObject({ ok: false, code: "idempotency_expired" });
      expect(await count("SELECT count(*) n FROM public.activity_events WHERE user_id = $1 AND event_type = 'break_start'", [u])).toBe(1);
    });

    it("cleanup is bounded to the caller's expired rows", async () => {
      const [a, b] = [user(), user()];
      await addUser(a);
      await addUser(b);
      const insert = (uid: string, n: number) =>
        pool.query(
          `INSERT INTO public.attendance_commands (user_id, idempotency_key, operation, fingerprint, result, created_at)
           SELECT $1, gen_random_uuid(), 'clock_in', 'x', '{}'::jsonb, now() - interval '30 days' FROM generate_series(1, $2)`,
          [uid, n],
        );
      await insert(a, 250);
      await insert(b, 5);
      await cmd(a, "clock_in");
      expect(await count("SELECT count(*) n FROM public.attendance_commands WHERE user_id = $1", [a])).toBe(150); // 100 of 250 expired rows removed per call
      expect(await count("SELECT count(*) n FROM public.attendance_commands WHERE user_id = $1", [b])).toBe(5); // other users untouched
    });
  });

  describe("breaks and clock-out", () => {
    it("break transitions are idempotent and write exactly one event each", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      const rs = await Promise.all(Array.from({ length: 15 }, () => cmd(u, "break_start")));
      expect(rs.every((r) => r.ok && r.attendance.state === "on_break")).toBe(true);
      expect(rs.filter((r) => r.outcome === "applied")).toHaveLength(1);
      expect(await count("SELECT count(*) n FROM public.activity_events WHERE user_id = $1 AND event_type = 'break_start'", [u])).toBe(1);
      const ends = await Promise.all(Array.from({ length: 15 }, () => cmd(u, "break_end")));
      expect(ends.filter((r) => r.outcome === "applied")).toHaveLength(1);
      expect(await count("SELECT count(*) n FROM public.activity_events WHERE user_id = $1 AND event_type = 'break_end'", [u])).toBe(1);
    });

    it("rejects breaks and clock-out with no open session, without writing", async () => {
      const u = user();
      await addUser(u);
      for (const op of ["break_start", "break_end", "clock_out"]) {
        expect(await cmd(u, op)).toMatchObject({ ok: false, code: "no_open_session" });
      }
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(0);
      const rejected = await count("SELECT count(*) n FROM public.attendance_audit WHERE user_id = $1 AND outcome = 'rejected'", [u]);
      expect(rejected).toBe(3);
    });

    it("rejects a session id that is not the open session", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      expect(await cmd(u, "break_start", { session: randomUUID() })).toMatchObject({ ok: false, code: "session_mismatch" });
      expect(await cmd(u, "clock_out", { session: randomUUID() })).toMatchObject({ ok: false, code: "session_mismatch" });
    });

    it("clock-out writes the time entry, deducts breaks, and 20 concurrent clock-outs make one entry", async () => {
      const u = user();
      await addUser(u);
      const inRes = await cmd(u, "clock_in");
      const sid = inRes.attendance.session!.sessionId;
      // Backdate the shift and place a 30 minute break inside it (setup only).
      await pool.query("UPDATE public.work_sessions SET started_at = now() - interval '2 hours' WHERE id = $1", [sid]);
      await pool.query(
        `INSERT INTO public.activity_events (organization_id, session_id, user_id, event_type, recorded_at) VALUES
         ($1, $2, $3, 'break_start', now() - interval '90 minutes'), ($1, $2, $3, 'break_end', now() - interval '60 minutes')`,
        [ORG, sid, u],
      );
      const rs = await Promise.all(Array.from({ length: 20 }, () => cmd(u, "clock_out", { session: sid })));
      expect(rs.every((r) => r.ok)).toBe(true);
      expect(rs.filter((r) => r.outcome === "applied")).toHaveLength(1);
      const done = rs.find((r) => r.outcome === "applied")!.completed!;
      expect(done.breakSeconds).toBe(1800);
      expect(Math.abs(done.durationSeconds - 5400)).toBeLessThanOrEqual(2); // 2h - 30min
      expect(new Set(rs.map((r) => r.completed!.timeEntryId)).size).toBe(1);
      const entry = await pool.query("SELECT duration_seconds, approval_status, started_at, ended_at FROM public.time_entries WHERE session_id = $1", [sid]);
      expect(entry.rowCount).toBe(1);
      expect(entry.rows[0].approval_status).toBe("pending");
      expect(entry.rows[0].ended_at >= entry.rows[0].started_at).toBe(true);
    });

    it("a clock-out while on break closes the break instead of paying it as work", async () => {
      const u = user();
      await addUser(u);
      const sid = (await cmd(u, "clock_in")).attendance.session!.sessionId;
      await pool.query("UPDATE public.work_sessions SET started_at = now() - interval '3 hours' WHERE id = $1", [sid]);
      await cmd(u, "break_start");
      await pool.query("UPDATE public.activity_events SET recorded_at = now() - interval '1 hour' WHERE session_id = $1 AND event_type = 'break_start'", [sid]);
      const out = await cmd(u, "clock_out");
      expect(Math.abs(out.completed!.breakSeconds - 3600)).toBeLessThanOrEqual(2);
      expect(Math.abs(out.completed!.durationSeconds - 7200)).toBeLessThanOrEqual(2);
      expect(await count("SELECT count(*) n FROM public.activity_events WHERE session_id = $1 AND event_type = 'break_end'", [sid])).toBe(1);
    });

    it("a late clock-out retry never closes a newer shift", async () => {
      const u = user();
      await addUser(u);
      const old = (await cmd(u, "clock_in")).attendance.session!.sessionId;
      await cmd(u, "clock_out", { session: old });
      const fresh = (await cmd(u, "clock_in")).attendance.session!.sessionId;
      const retry = await cmd(u, "clock_out", { session: old });
      expect(retry).toMatchObject({ ok: true, outcome: "noop" });
      expect(retry.attendance.session!.sessionId).toBe(fresh);
      expect(retry.attendance.state).toBe("clocked_in");
    });

    it("clock-in racing clock-out always ends in a consistent state", async () => {
      for (let round = 0; round < 8; round++) {
        const u = user();
        await addUser(u);
        await cmd(u, "clock_in");
        await Promise.all([cmd(u, "clock_out"), cmd(u, "clock_in"), cmd(u, "clock_out"), cmd(u, "clock_in")]);
        const open = await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1 AND status IN ('active','paused')", [u]);
        const done = await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1 AND status = 'completed'", [u]);
        const entries = await count("SELECT count(*) n FROM public.time_entries WHERE user_id = $1", [u]);
        expect(open).toBeLessThanOrEqual(1);
        expect(entries).toBe(done); // exactly one entry per finished shift
      }
    });

    it("the attendance revision only goes up, across shifts and through 'no shift'", async () => {
      const u = user();
      await addUser(u);
      const current = async () =>
        (await asUser<{ r: Result }>(pool, u, "SELECT public.attendance_current($1) AS r", [ORG]))[0].r.attendance;
      expect((await current()).revision).toBe(0); // never had a shift
      const seen: Array<{ state: string; revision: number }> = [];
      const note = (r: Result) => seen.push({ state: r.attendance.state, revision: r.attendance.revision });
      const a = await cmd(u, "clock_in"); note(a);
      note(await cmd(u, "clock_in")); // no-op: no change
      note(await cmd(u, "break_start"));
      note(await cmd(u, "break_start")); // no-op
      note(await cmd(u, "break_end"));
      note(await cmd(u, "clock_out", { session: a.attendance.session!.sessionId }));
      note(await cmd(u, "clock_in")); // a different shift
      note(await cmd(u, "clock_out"));
      expect(seen.map((x) => x.state)).toEqual([
        "clocked_in", "clocked_in", "on_break", "on_break", "clocked_in", "clocked_out", "clocked_in", "clocked_out",
      ]);
      expect(seen.map((x) => x.revision)).toEqual([1, 1, 2, 2, 3, 4, 5, 6]);
      expect((await current()).revision).toBe(6);
    });

    it("orders active -> no shift -> new shift for clients that see responses out of order", async () => {
      const u = user();
      await addUser(u);
      const first = await cmd(u, "clock_in");
      const out = await cmd(u, "clock_out");
      const second = await cmd(u, "clock_in");
      // Whatever order these three answers arrive in, the highest revision is the truth.
      const arrived = [second, first, out];
      const winner = arrived.reduce((best, r) => (r.attendance.revision > best.attendance.revision ? r : best));
      expect(winner).toBe(second);
      expect(winner.attendance.state).toBe("clocked_in");
      expect(winner.attendance.session!.sessionId).not.toBe(first.attendance.session!.sessionId);
      expect(out.attendance.revision).toBeGreaterThan(first.attendance.revision);
      expect(second.attendance.revision).toBeGreaterThan(out.attendance.revision);
    });

    it("readers racing writers never see the revision go backwards or a state that does not match it", async () => {
      const u = user();
      await addUser(u);
      let running = true;
      const reads: Array<{ state: string; revision: number }> = [];
      const reader = (async () => {
        while (running) {
          const rows = await asUser<{ r: Result }>(pool, u, "SELECT public.attendance_current($1) AS r", [ORG]);
          reads.push({ state: rows[0].r.attendance.state, revision: rows[0].r.attendance.revision });
        }
      })();
      const writers = Promise.all([0, 1, 2].map(async () => {
        for (let i = 0; i < 6; i++) {
          await cmd(u, "clock_in");
          await cmd(u, "break_start");
          await cmd(u, "break_end");
          await cmd(u, "clock_out");
        }
      }));
      await writers;
      running = false;
      await reader;
      expect(reads.length).toBeGreaterThan(5);
      // Each read is one snapshot: one revision always maps to one state.
      const byRevision = new Map<number, string>();
      for (const r of reads) {
        expect(byRevision.get(r.revision) ?? r.state).toBe(r.state);
        byRevision.set(r.revision, r.state);
      }
    });

    it("any writer bumps the revision, including the older app that skips these functions", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      const rev = async () => Number((await pool.query("SELECT public.attendance_revision($1) AS r", [u])).rows[0].r);
      const before = await rev();
      await pool.query("UPDATE public.work_sessions SET status = 'paused' WHERE user_id = $1", [u]); // a writer outside the functions (clients are locked out by 00022)
      expect(await rev()).toBe(before + 1);
      await pool.query("UPDATE public.work_sessions SET status = 'completed', ended_at = now() WHERE user_id = $1", [u]);
      expect(await rev()).toBe(before + 2);
    });

    it("a rolled-back change leaves the revision alone, and clients cannot read or write the counter", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      const client = await pool.connect();
      await client.query("BEGIN");
      await client.query("UPDATE public.work_sessions SET notes = 'x' WHERE user_id = $1", [u]);
      await client.query("ROLLBACK");
      client.release();
      expect(Number((await pool.query("SELECT public.attendance_revision($1) AS r", [u])).rows[0].r)).toBe(1);
      await expect(asUser(pool, u, "SELECT * FROM public.attendance_versions")).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "UPDATE public.attendance_versions SET revision = 0")).rejects.toMatchObject({ code: "42501" });
    });

    it("keeps timestamps in order", async () => {
      const u = user();
      await addUser(u);
      const sid = (await cmd(u, "clock_in")).attendance.session!.sessionId;
      await cmd(u, "break_start");
      await cmd(u, "break_end");
      await cmd(u, "clock_out");
      const w = (await pool.query("SELECT started_at, ended_at FROM public.work_sessions WHERE id = $1", [sid])).rows[0];
      const ev = (await pool.query("SELECT recorded_at FROM public.activity_events WHERE session_id = $1 ORDER BY recorded_at", [sid])).rows;
      expect(ev.every((e) => e.recorded_at >= w.started_at && e.recorded_at <= w.ended_at)).toBe(true);
    });
  });

  describe("break time calculation", () => {
    const sql = (events: Array<[string, string]>) =>
      asUser(pool, null, "SELECT 1").then(async () => {
        const sid = randomUUID();
        const u = user();
        await addUser(u);
        await pool.query("INSERT INTO public.work_sessions (id, organization_id, user_id, status, started_at, ended_at) VALUES ($1,$2,$3,'completed', now() - interval '5 hours', now())", [sid, ORG, u]);
        for (const [type, ago] of events) {
          await pool.query("INSERT INTO public.activity_events (organization_id, session_id, user_id, event_type, recorded_at) VALUES ($1,$2,$3,$4, now() - $5::interval)", [ORG, sid, u, type, ago]);
        }
        const r = await pool.query("SELECT public.attendance_break_seconds($1, now()) AS s", [sid]);
        return Number(r.rows[0].s);
      });
    const near = (v: number, e: number) => expect(Math.abs(v - e)).toBeLessThanOrEqual(2);

    it("matches the rules both clients rely on", async () => {
      near(await sql([["break_start", "3 hours"], ["break_end", "2 hours 30 minutes"]]), 1800);
      near(await sql([["break_start", "1 hour"]]), 3600); // still open
      near(await sql([["break_start", "4 hours"], ["break_start", "1 hour"], ["break_end", "30 minutes"]]), 1800); // restart
      near(await sql([["break_end", "2 hours"]]), 0); // end without start
      near(await sql([["break_start", "4 hours"], ["break_end", "3 hours"], ["break_start", "2 hours"], ["break_end", "1 hour"]]), 7200);
      expect(await sql([])).toBe(0);
    });
  });

  describe("long and forgotten shifts", () => {
    it("warns after 16 hours but never closes, changes or backdates the shift", async () => {
      const u = user();
      await addUser(u);
      const sid = (await cmd(u, "clock_in")).attendance.session!.sessionId;
      await pool.query("UPDATE public.work_sessions SET started_at = now() - interval '20 hours' WHERE id = $1", [sid]);
      const before = (await pool.query("SELECT started_at FROM public.work_sessions WHERE id = $1", [sid])).rows[0].started_at;
      const again = await cmd(u, "clock_in");
      expect(again.outcome).toBe("noop");
      expect(again.attendance.session!.stale).toBe(true);
      const current = await asUser<{ r: Result }>(pool, u, "SELECT public.attendance_current($1) AS r", [ORG]);
      expect(current[0].r.attendance.session!.stale).toBe(true);
      const row = (await pool.query("SELECT status, started_at, ended_at FROM public.work_sessions WHERE id = $1", [sid])).rows[0];
      expect(row.status).toBe("active");
      expect(row.ended_at).toBeNull();
      expect(row.started_at).toEqual(before);
      // A deliberate clock-out keeps the real times and flags the entry for review.
      const out = await cmd(u, "clock_out");
      expect(out.completed!.flagReason).toBe("long_shift");
      const e = (await pool.query("SELECT started_at, flag_reason FROM public.time_entries WHERE session_id = $1", [sid])).rows[0];
      expect(e.started_at).toEqual(before);
    });

    it("a normal shift is not flagged", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      expect((await cmd(u, "clock_out")).completed!.flagReason).toBeNull();
    });
  });

  describe("authorization", () => {
    it("refuses callers without a verified identity", async () => {
      await expect(asUser(pool, null, "SELECT public.attendance_command('clock_in', $1)", [ORG])).rejects.toMatchObject({ code: "28000" });
    });

    it("anon cannot execute the commands", async () => {
      const u = user();
      await addUser(u);
      await expect(asUser(pool, u, "SELECT public.attendance_command('clock_in', $1)", [ORG], "anon")).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "SELECT public.attendance_review_entry($1, 'approved')", [randomUUID()], "anon")).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "SELECT public.attendance_current($1)", [ORG], "anon")).rejects.toMatchObject({ code: "42501" });
    });

    it("clients cannot call the internal helpers", async () => {
      const u = user();
      await addUser(u);
      await expect(asUser(pool, u, "SELECT public.attendance_state($1)", [u])).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "SELECT public.attendance_log($1,$2,$2,'x',null,null,'api','applied','{}')", [ORG, u])).rejects.toMatchObject({ code: "42501" });
    });

    it("refuses pending members, other workspaces, rejected and super admin accounts", async () => {
      const pending = user();
      await addUser(pending, { approved: false });
      const outsider = user();
      await addUser(outsider, { org: OTHER_ORG });
      const admin = user();
      await addUser(admin, { profileRole: "super_admin" });
      const pendingSignup = user();
      await addUser(pendingSignup, { approved: false, pendingSignup: true });
      for (const u of [pending, outsider, admin, pendingSignup]) {
        expect(await cmd(u, "clock_in")).toMatchObject({ ok: false, code: "forbidden" });
      }
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = ANY($1)", [[pending, outsider, admin, pendingSignup]])).toBe(0);
    });

    it("an approved manager may track their own time", async () => {
      const m = user();
      await addUser(m, { role: "manager" });
      expect((await cmd(m, "clock_in")).ok).toBe(true);
    });

    it("a client-supplied organization the user does not belong to is refused", async () => {
      const u = user();
      await addUser(u);
      expect(await cmd(u, "clock_in", { org: OTHER_ORG })).toMatchObject({ ok: false, code: "forbidden" });
      expect(await cmd(u, "clock_in", { org: null })).toMatchObject({ ok: false, code: "forbidden" });
    });

    it("rejects invalid operations and sources", async () => {
      const u = user();
      await addUser(u);
      await expect(cmd(u, "delete_everything")).rejects.toMatchObject({ code: "22023" });
      await expect(cmd(u, "clock_in", { source: "manager" })).rejects.toMatchObject({ code: "22023" });
    });

    it("a hostile search_path cannot redirect the functions", async () => {
      const u = user();
      await addUser(u);
      await pool.query("CREATE SCHEMA IF NOT EXISTS evil");
      await pool.query("CREATE TABLE IF NOT EXISTS evil.work_sessions (LIKE public.work_sessions INCLUDING ALL)");
      await pool.query("GRANT USAGE ON SCHEMA evil TO authenticated");
      const rows = await asUser<{ r: Result }>(
        pool, u, "SELECT set_config('search_path', 'evil, public', true) AS _, public.attendance_command('clock_in', $1) AS r", [ORG]);
      expect(rows[0].r.ok).toBe(true);
      expect(await count("SELECT count(*) n FROM evil.work_sessions")).toBe(0);
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(1);
    });
  });

  describe("audit trail and idempotency table protection", () => {
    it("clients cannot read or write command records or modify the audit trail", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in", { key: randomUUID() });
      await expect(asUser(pool, u, "SELECT * FROM public.attendance_commands")).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "INSERT INTO public.attendance_audit (organization_id,user_id,actor_id,operation,source,outcome) VALUES ($1,$2,$2,'x','api','applied')", [ORG, u])).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "UPDATE public.attendance_audit SET outcome = 'noop'")).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(pool, u, "DELETE FROM public.attendance_audit")).rejects.toMatchObject({ code: "42501" });
      // Even the table owner cannot edit history.
      await expect(pool.query("UPDATE public.attendance_audit SET outcome = 'noop'")).rejects.toThrow(/append-only/);
      await expect(pool.query("DELETE FROM public.attendance_audit")).rejects.toThrow(/append-only/);
      await expect(pool.query("TRUNCATE public.attendance_audit")).rejects.toThrow(/append-only/);
    });

    it("employees see only their own audit rows; managers see their workspace", async () => {
      const [a, b, m] = [user(), user(), user()];
      await addUser(a);
      await addUser(b);
      await addUser(m, { role: "manager" });
      await cmd(a, "clock_in");
      await cmd(b, "clock_in");
      const own = await asUser<{ user_id: string }>(pool, a, "SELECT user_id FROM public.attendance_audit");
      expect(new Set(own.map((r) => r.user_id))).toEqual(new Set([a]));
      const seen = await asUser<{ user_id: string }>(pool, m, "SELECT user_id FROM public.attendance_audit");
      expect(new Set(seen.map((r) => r.user_id)).has(a) && new Set(seen.map((r) => r.user_id)).has(b)).toBe(true);
    });

    it("the database allows only one time entry per session", async () => {
      const u = user();
      await addUser(u);
      const out = await cmd(u, "clock_in").then(() => cmd(u, "clock_out"));
      await expect(
        pool.query(
          "INSERT INTO public.time_entries (organization_id, session_id, user_id, started_at, ended_at, duration_seconds) VALUES ($1,$2,$3,now(),now(),0)",
          [ORG, out.completed!.sessionId, u],
        ),
      ).rejects.toMatchObject({ code: "23505" });
    });
  });

  describe("rejected commands are audited durably", () => {
    const rows = (u: string, outcome = "rejected") =>
      pool.query("SELECT operation, outcome, organization_id, detail FROM public.attendance_audit WHERE user_id = $1 AND outcome = $2 ORDER BY id", [u, outcome]).then((r) => r.rows);

    it("records authorization failures without attributing them to a workspace", async () => {
      const outsider = user();
      await addUser(outsider, { org: OTHER_ORG });
      const pending = user();
      await addUser(pending, { approved: false });
      const guessed = randomUUID();
      expect(await cmd(outsider, "clock_in", { org: ORG, source: "extension" })).toMatchObject({ code: "forbidden" });
      expect(await cmd(pending, "clock_out", { org: ORG })).toMatchObject({ code: "forbidden" });
      expect(await cmd(outsider, "break_start", { org: guessed })).toMatchObject({ code: "forbidden" });
      // The response is over; a separate connection still sees the rows.
      const o = await rows(outsider);
      expect(o).toHaveLength(2);
      expect(o.every((r) => r.organization_id === null && r.detail.code === "forbidden")).toBe(true);
      expect(o[0].detail.claimed_organization_id).toBe(ORG);
      expect((await rows(pending))[0]).toMatchObject({ operation: "clock_out", organization_id: null });
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = ANY($1)", [[outsider, pending]])).toBe(0);
    });

    it("throttles repeated identical denials and hides them from other workspaces' managers", async () => {
      const outsider = user();
      await addUser(outsider, { org: OTHER_ORG });
      const mgr = user();
      await addUser(mgr, { role: "manager" });
      for (let i = 0; i < 5; i++) await cmd(outsider, "clock_in", { org: ORG });
      expect(await rows(outsider)).toHaveLength(1);
      const seen = await asUser<{ user_id: string }>(pool, mgr, "SELECT user_id FROM public.attendance_audit");
      expect(seen.some((r) => r.user_id === outsider)).toBe(false);
    });

    it("records invalid state transitions, key conflicts, expired retries and bad projects", async () => {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_out"); // not clocked in
      await cmd(u, "clock_in");
      await cmd(u, "break_start", { session: randomUUID() }); // wrong shift
      const key = randomUUID();
      await cmd(u, "break_start", { key });
      await cmd(u, "clock_out", { key }); // key reused for another operation
      await pool.query("UPDATE public.attendance_commands SET created_at = now() - interval '9 days' WHERE user_id = $1", [u]);
      await cmd(u, "break_start", { key }); // late retry
      await cmd(u, "clock_out");
      await cmd(u, "clock_in", { project: randomUUID() }); // unknown project
      expect((await rows(u)).map((r) => r.detail.code)).toEqual([
        "no_open_session", "session_mismatch", "idempotency_conflict", "idempotency_expired", "invalid_project",
      ]);
      expect((await rows(u, "applied")).map((r) => r.operation)).toEqual(["clock_in", "break_start", "clock_out"]);
    });

    it("rolls nothing back: a rejected command leaves attendance data unchanged", async () => {
      const u = user();
      await addUser(u);
      const before = await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u]);
      await cmd(u, "clock_out");
      expect(await count("SELECT count(*) n FROM public.work_sessions WHERE user_id = $1", [u])).toBe(before);
    });
  });

  describe("clock-in details", () => {
    it("stores a project from the same workspace and trimmed notes, and rejects foreign projects", async () => {
      const u = user();
      await addUser(u);
      const [mine, foreign] = [randomUUID(), randomUUID()];
      await pool.query("INSERT INTO public.projects (id, organization_id, name) VALUES ($1,$2,'P'), ($3,$4,'Q')", [mine, ORG, foreign, OTHER_ORG]);
      expect(await cmd(u, "clock_in", { project: foreign })).toMatchObject({ ok: false, code: "invalid_project" });
      await cmd(u, "clock_in", { project: mine, notes: "  fixing login  " });
      const row = (await pool.query("SELECT project_id, notes FROM public.work_sessions WHERE user_id = $1", [u])).rows[0];
      expect(row).toEqual({ project_id: mine, notes: "fixing login" });
      const out = await cmd(u, "clock_out");
      const entry = (await pool.query("SELECT project_id, description FROM public.time_entries WHERE id = $1", [out.completed!.timeEntryId])).rows[0];
      expect(entry).toEqual({ project_id: mine, description: "fixing login" });
    });

    it("rejects oversized notes", async () => {
      const u = user();
      await addUser(u);
      await expect(cmd(u, "clock_in", { notes: "x".repeat(1001) })).rejects.toMatchObject({ code: "22023" });
    });
  });

  describe("manager review and corrections", () => {
    async function finishedEntry() {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      const out = await cmd(u, "clock_out");
      await pool.query("UPDATE public.time_entries SET duration_seconds = 3600 WHERE id = $1", [out.completed!.timeEntryId]); // setup
      return { u, entry: out.completed!.timeEntryId };
    }
    const review = (uid: string, entry: string, decision: string, note: string | null = null) =>
      asUser<{ r: Record<string, unknown> }>(pool, uid, "SELECT public.attendance_review_entry($1, $2, $3) AS r", [entry, decision, note]).then((r) => r[0].r);
    const adjust = (uid: string, entry: string, seconds: number, reason: string | null) =>
      asUser<{ r: Record<string, unknown> }>(pool, uid, "SELECT public.attendance_adjust_entry($1, $2, $3) AS r", [entry, seconds, reason]).then((r) => r[0].r);

    it("a manager approves with a note, and the decision is audited with old and new values", async () => {
      const { u, entry } = await finishedEntry();
      const m = user();
      await addUser(m, { role: "manager" });
      expect(await review(m, entry, "approved", "Looks right")).toMatchObject({ ok: true, outcome: "applied" });
      const row = (await pool.query("SELECT approval_status, review_note, reviewed_by FROM public.time_entries WHERE id = $1", [entry])).rows[0];
      expect(row).toEqual({ approval_status: "approved", review_note: "Looks right", reviewed_by: m });
      const a = (await pool.query("SELECT actor_id, user_id, source, detail FROM public.attendance_audit WHERE time_entry_id = $1 AND operation = 'review_entry'", [entry])).rows[0];
      expect(a).toMatchObject({ actor_id: m, user_id: u, source: "manager", detail: { old: "pending", new: "approved", note: "Looks right" } });
      expect(await review(m, entry, "approved")).toMatchObject({ outcome: "noop" });
      expect(await review(m, entry, "rejected")).toMatchObject({ ok: false, code: "already_reviewed" });
    });

    it("members, outsiders, other workspaces' managers and the employee's own manager role cannot review", async () => {
      const { u, entry } = await finishedEntry();
      const otherManager = user();
      await pool.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1,'C',$2) ON CONFLICT DO NOTHING", [OTHER_ORG, `s-${OTHER_ORG}`]);
      await addUser(otherManager, { org: OTHER_ORG, role: "manager" });
      const pendingManager = user();
      await addUser(pendingManager, { role: "manager", approved: false });
      for (const who of [u, otherManager, pendingManager]) {
        expect(await review(who, entry, "approved")).toMatchObject({ ok: false, code: "forbidden" });
      }
      expect(await review(otherManager, randomUUID(), "approved")).toMatchObject({ code: "forbidden" }); // same answer for missing
      const status = (await pool.query("SELECT approval_status FROM public.time_entries WHERE id = $1", [entry])).rows[0];
      expect(status.approval_status).toBe("pending");
      expect(await count("SELECT count(*) n FROM public.attendance_audit WHERE operation = 'review_entry' AND outcome = 'rejected' AND organization_id IS NULL")).toBeGreaterThanOrEqual(3);
    });

    it("a manager cannot review their own time", async () => {
      const m = user();
      await addUser(m, { role: "manager" });
      await cmd(m, "clock_in");
      const out = await cmd(m, "clock_out");
      expect(await review(m, out.completed!.timeEntryId, "approved")).toMatchObject({ ok: false, code: "own_entry" });
    });

    it("an adjustment needs a reason, keeps the original in the audit trail, and never touches timestamps", async () => {
      const { u, entry } = await finishedEntry();
      const m = user();
      await addUser(m, { role: "manager" });
      const before = (await pool.query("SELECT started_at, ended_at, session_id FROM public.time_entries WHERE id = $1", [entry])).rows[0];
      expect(await adjust(m, entry, 1800, "  ")).toMatchObject({ ok: false, code: "reason_required" });
      expect(await adjust(m, entry, 1800, "Forgot to clock out for lunch")).toMatchObject({ ok: true, durationSeconds: 1800 });
      const after = (await pool.query("SELECT started_at, ended_at, session_id, duration_seconds, flag_reason FROM public.time_entries WHERE id = $1", [entry])).rows[0];
      expect({ s: after.started_at, e: after.ended_at, id: after.session_id }).toEqual({ s: before.started_at, e: before.ended_at, id: before.session_id });
      expect(after).toMatchObject({ duration_seconds: 1800, flag_reason: "adjusted" });
      const a = (await pool.query("SELECT actor_id, user_id, created_at, detail FROM public.attendance_audit WHERE time_entry_id = $1 AND operation = 'adjust_entry' AND outcome = 'applied'", [entry])).rows[0];
      expect(a).toMatchObject({ actor_id: m, user_id: u, detail: { old_duration_seconds: 3600, new_duration_seconds: 1800, reason: "Forgot to clock out for lunch" } });
      expect(a.created_at).toBeInstanceOf(Date);
      // Members cannot adjust their own entries either.
      expect(await adjust(u, entry, 99999, "I worked more")).toMatchObject({ ok: false, code: "forbidden" });
    });
  });

  describe("direct writes to time entries (migration 00021)", () => {
    async function entryFor() {
      const u = user();
      await addUser(u);
      await cmd(u, "clock_in");
      const out = await cmd(u, "clock_out");
      return { u, id: out.completed!.timeEntryId, sid: out.completed!.sessionId };
    }

    it("members cannot change calculated time, timestamps, ownership or approval", async () => {
      const { u, id } = await entryFor();
      for (const set of ["duration_seconds = 999999", "approval_status = 'approved'", "ended_at = now() + interval '5 hours'", "started_at = now() - interval '9 hours'", "session_id = NULL", "flag_reason = 'none'", "review_note = 'ok'"]) {
        await expect(asUser(pool, u, `UPDATE public.time_entries SET ${set} WHERE id = $1`, [id])).rejects.toMatchObject({ code: "42501" });
      }
      const row = (await pool.query("SELECT approval_status, duration_seconds FROM public.time_entries WHERE id = $1", [id])).rows[0];
      expect(row.approval_status).toBe("pending");
    });

    it("managers cannot edit durations or approve by writing to the table", async () => {
      const { id } = await entryFor();
      const m = user();
      await addUser(m, { role: "manager" });
      for (const set of ["duration_seconds = 1", "approval_status = 'approved'", "ended_at = now()"]) {
        await expect(asUser(pool, m, `UPDATE public.time_entries SET ${set} WHERE id = $1`, [id])).rejects.toMatchObject({ code: "42501" });
      }
      expect(await review(m, id)).toMatchObject({ ok: true });
      async function review(uid: string, entry: string) {
        return asUser<{ r: Record<string, unknown> }>(pool, uid, "SELECT public.attendance_review_entry($1,'rejected') AS r", [entry]).then((r) => r[0].r);
      }
    });

    it("members can still add pending manual entries, but not approved or session-linked ones", async () => {
      const { u, sid } = await entryFor();
      const ins = (cols: string) =>
        asUser(pool, u, `INSERT INTO public.time_entries (organization_id, user_id, started_at, ended_at, duration_seconds, ${cols.split("=")[0]}) VALUES ($1,$2,now(),now(),600, ${cols.split("=")[1]})`, [ORG, u]);
      await asUser(pool, u, "INSERT INTO public.time_entries (organization_id, user_id, entry_type, approval_status, started_at, ended_at, duration_seconds) VALUES ($1,$2,'manual','pending',now(),now(),600)", [ORG, u]);
      await expect(ins("approval_status='approved'")).rejects.toMatchObject({ code: "42501" });
      await expect(ins("entry_type='automatic'")).rejects.toMatchObject({ code: "42501" });
      await expect(
        asUser(pool, u, "INSERT INTO public.time_entries (organization_id, user_id, session_id, entry_type, started_at, ended_at) VALUES ($1,$2,$3,'manual',now(),now())", [ORG, u, sid]),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("still allows editing a description", async () => {
      const { u, id } = await entryFor();
      await asUser(pool, u, "UPDATE public.time_entries SET description = 'notes' WHERE id = $1", [id]);
      expect((await pool.query("SELECT description FROM public.time_entries WHERE id = $1", [id])).rows[0].description).toBe("notes");
    });
  });

  describe("migration safety", () => {
    it("aborts without changing anything when historical duplicates exist", async () => {
      await server.createDatabase("legacy", "00019_realtime_activity_publication.sql");
      const legacy = server.pool("legacy");
      const [org, u, sid] = [randomUUID(), randomUUID(), randomUUID()];
      await legacy.query("INSERT INTO auth.users (id, email) VALUES ($1, 'x@t.io')", [u]);
      await legacy.query("INSERT INTO public.organizations (id, name) VALUES ($1, 'O')", [org]);
      await legacy.query("INSERT INTO public.work_sessions (id, organization_id, user_id, status, ended_at) VALUES ($1,$2,$3,'completed', now())", [sid, org, u]);
      for (let i = 0; i < 2; i++) {
        await legacy.query("INSERT INTO public.time_entries (organization_id, session_id, user_id, started_at, ended_at, duration_seconds) VALUES ($1,$2,$3,now(),now(),60)", [org, sid, u]);
      }
      const migration = path.resolve(__dirname, "../../../supabase/migrations/00020_attendance_commands.sql");
      expect(fs.existsSync(migration)).toBe(true);
      await expect(server.applyFile("legacy", migration)).rejects.toThrow(/more than one entry/);
      const after = await legacy.query("SELECT count(*)::int n FROM public.time_entries");
      expect(after.rows[0].n).toBe(2); // untouched
      const objects = await legacy.query("SELECT to_regclass('public.attendance_commands') AS c");
      expect(objects.rows[0].c).toBeNull(); // nothing applied
    });

    it("applies cleanly to a database with existing history and leaves it untouched", async () => {
      await server.createDatabase("history", "00019_realtime_activity_publication.sql");
      const h = server.pool("history");
      const [org, u, sid] = [randomUUID(), randomUUID(), randomUUID()];
      await h.query("INSERT INTO auth.users (id, email) VALUES ($1, 'y@t.io')", [u]);
      await h.query("INSERT INTO public.organizations (id, name) VALUES ($1, 'O')", [org]);
      await h.query("INSERT INTO public.work_sessions (id, organization_id, user_id, status, ended_at) VALUES ($1,$2,$3,'completed', now())", [sid, org, u]);
      await h.query("INSERT INTO public.time_entries (organization_id, session_id, user_id, started_at, ended_at, duration_seconds) VALUES ($1,$2,$3,now(),now(),60)", [org, sid, u]);
      const snap = async () => JSON.stringify([
        (await h.query("SELECT id, status, started_at, ended_at FROM public.work_sessions ORDER BY id")).rows,
        (await h.query("SELECT id, session_id, duration_seconds, approval_status, started_at, ended_at FROM public.time_entries ORDER BY id")).rows,
      ]);
      const before = await snap();
      await server.applyFile("history", path.resolve(__dirname, "../../../supabase/migrations/00020_attendance_commands.sql"));
      expect(await snap()).toBe(before);
    });
  });
});
