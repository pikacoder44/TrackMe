import { createRequire } from "module";
import { beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);

// ---- in-memory Supabase stand-in -----------------------------------------
type Row = Record<string, unknown>;
interface Result {
  data: unknown;
  error: { message: string; code?: string } | null;
}

const db = vi.hoisted(() => ({
  tables: { work_sessions: [], activity_events: [], time_entries: [] } as Record<string, Row[]>,
  userId: "11111111-1111-4111-8111-111111111111",
  orgId: "22222222-2222-4222-8222-222222222222",
  allowed: true,
}));

function matches(row: Row, filters: Array<(r: Row) => boolean>) {
  return filters.every((f) => f(row));
}

class Query implements PromiseLike<Result> {
  private filters: Array<(r: Row) => boolean> = [];
  private op: "select" | "insert" | "upsert" | "update" = "select";
  private payload: Row[] = [];
  private patch: Row = {};
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private max = Infinity;
  private orderBy: { key: string; asc: boolean } | null = null;
  private returning = false;
  constructor(private table: string) {}

  select() {
    this.returning = true;
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push((r) => r[key] === value);
    return this;
  }
  in(key: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[key]));
    return this;
  }
  order(key: string, opts?: { ascending?: boolean }) {
    this.orderBy = { key, asc: opts?.ascending ?? true };
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = "insert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = "upsert";
    this.payload = rows;
    this.upsertOpts = opts;
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.patch = patch;
    return this;
  }
  async maybeSingle() {
    const res = await this.run();
    const rows = (res.data as Row[]) ?? [];
    return { data: rows[0] ?? null, error: res.error };
  }
  async single() {
    const res = await this.maybeSingle();
    return res.data ? res : { data: null, error: { message: "Not found" } };
  }
  then<T1, T2>(
    ok?: ((v: Result) => T1 | PromiseLike<T1>) | null,
    fail?: ((e: unknown) => T2 | PromiseLike<T2>) | null,
  ) {
    return this.run().then(ok, fail);
  }

  private async run(): Promise<Result> {
    const rows = db.tables[this.table];
    if (this.op === "insert" || this.op === "upsert") {
      const stored: Row[] = [];
      for (const input of this.payload) {
        const row: Row = { id: crypto.randomUUID(), ...input };
        if (this.table === "work_sessions") {
          const open = rows.some(
            (r) => r.user_id === row.user_id && ["active", "paused"].includes(r.status as string),
          );
          if (open && ["active", "paused"].includes(row.status as string)) {
            return { data: null, error: { message: "duplicate key", code: "23505" } };
          }
        }
        if (
          this.op === "insert" &&
          this.table === "activity_events" &&
          row.idempotency_key &&
          rows.some((r) => r.idempotency_key === row.idempotency_key)
        ) {
          return { data: null, error: { message: "duplicate key", code: "23505" } };
        }
        const key = this.upsertOpts.onConflict;
        if (this.op === "upsert" && key && rows.some((r) => r[key] === row[key])) continue;
        rows.push(row);
        stored.push(row);
      }
      return { data: this.returning ? stored : null, error: null };
    }
    if (this.op === "update") {
      const hit = rows.filter((r) => matches(r, this.filters));
      hit.forEach((r) => Object.assign(r, this.patch));
      return { data: this.returning ? hit : null, error: null };
    }
    let out = rows.filter((r) => matches(r, this.filters));
    if (this.orderBy) {
      const { key, asc } = this.orderBy;
      out = [...out].sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : 1) * (asc ? 1 : -1));
    }
    return { data: out.slice(0, this.max), error: null };
  }
}

// Minimal stand-in for the attendance_command / attendance_current database
// functions. The real rules are proven against PostgreSQL in src/tests/db.
function stateFor() {
  const open = db.tables.work_sessions.find(
    (s) => s.user_id === db.userId && ["active", "paused"].includes(s.status as string),
  );
  return {
    state: !open ? "clocked_out" : open.status === "paused" ? "on_break" : "clocked_in",
    session: open
      ? { sessionId: open.id, organizationId: open.organization_id, status: open.status, startedAt: open.started_at, revision: 1, breakSeconds: 0, stale: false }
      : null,
    asOf: new Date().toISOString(),
  };
}
function rpc(name: string, args: Record<string, unknown>) {
  if (!db.allowed || args.p_organization_id !== db.orgId) {
    return { data: { ok: false, code: "forbidden" }, error: null };
  }
  const open = db.tables.work_sessions.find(
    (s) => s.user_id === db.userId && ["active", "paused"].includes(s.status as string),
  );
  if (name === "attendance_current") {
    return { data: { ok: true, attendance: stateFor() }, error: null };
  }
  const op = args.p_operation as string;
  const done = (outcome: string, extra: Row = {}) => ({
    data: { ok: true, operation: op, outcome, replayed: false, attendance: stateFor(), ...extra },
    error: null,
  });
  if (op === "clock_in") {
    if (open) return done("noop");
    db.tables.work_sessions.push({
      id: crypto.randomUUID(), organization_id: db.orgId, user_id: db.userId,
      status: "active", started_at: new Date().toISOString(),
    });
    return done("applied");
  }
  if (!open || (args.p_session_id && args.p_session_id !== open.id)) {
    return { data: { ok: false, code: open ? "session_mismatch" : "no_open_session", attendance: stateFor() }, error: null };
  }
  if (op === "break_start" || op === "break_end") {
    open.status = op === "break_start" ? "paused" : "active";
    return done("applied");
  }
  open.status = "completed";
  open.ended_at = new Date().toISOString();
  db.tables.time_entries.push({ session_id: open.id, user_id: db.userId });
  return done("applied", { completed: { sessionId: open.id, durationSeconds: 0 } });
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => new Query(table),
    rpc: async (name: string, args: Record<string, unknown>) => rpc(name, args),
    auth: { getUser: async () => ({ data: { user: { id: db.userId } }, error: null }) },
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({
  resolveUserSystemRole: async () => ({
    role: "member",
    organizationId: db.orgId,
    approvalStatus: db.allowed ? "approved" : "pending",
    isPendingSignup: !db.allowed,
  }),
}));
vi.mock("@/lib/tracking-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tracking-access")>()),
  getTrackingAccess: async () =>
    db.allowed
      ? {
          ok: true,
          user: { id: db.userId },
          organizationId: db.orgId,
          decision: { status: "approved", canTrack: true, organizationId: db.orgId },
        }
      : {
          ok: false,
          httpStatus: 403,
          decision: { status: "pending", canTrack: false, organizationId: null },
        },
}));
// The sync route counts every request; the counter is a service-role call.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: { allowed: true, retry_after_seconds: 0 }, error: null }),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { clockIn, clockOut, pauseSession } from "@/app/dashboard/actions";
import { GET as getCurrentSession } from "@/app/api/v1/sessions/current/route";
import { POST as postEvents } from "@/app/api/v1/events/sync/route";
import type { NextRequest } from "next/server";

// ---- the real extension modules, with an in-memory chrome.storage --------
interface Tick {
  idempotency_key: string;
  session_id: string;
  user_id: string;
  event_type: string;
  timestamp: string;
}
const { createSyncEngine, createSessionReconciler } = require("../../extension/sync-engine.js") as {
  createSyncEngine: (deps: unknown) => {
    appendEvent: (e: Tick) => Promise<void>;
    drain: () => Promise<string>;
  };
  createSessionReconciler: (deps: unknown) => () => Promise<{
    changed: boolean;
    startedTracking: boolean;
    result: { ok: boolean; kind?: string };
  }>;
};

function formData(values: Record<string, string>) {
  const fd = new FormData();
  Object.entries(values).forEach(([k, v]) => fd.set(k, v));
  return fd;
}

function createExtension() {
  const store: Record<string, unknown> = {
    authToken: `h.${Buffer.from(JSON.stringify({ sub: db.userId })).toString("base64url")}.s`,
    approvalStatus: "approved",
    sessionStatus: "offline",
    sessionId: null,
    organizationId: null,
    eventQueue: [],
  };
  const getStorage = async (keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, structuredClone(store[k])]));
  const setStorage = async (items: Record<string, unknown>) => {
    Object.assign(store, structuredClone(items));
  };
  const serverResponses: Array<{ status: number; body: Record<string, unknown> }> = [];

  const authHeaders = { authorization: "Bearer token", "content-type": "application/json" };

  const reconcile = createSessionReconciler({
    getStorage,
    setStorage,
    fetchCurrent: async () => {
      const res = await getCurrentSession(
        new Request("http://test/api/v1/sessions/current", { headers: authHeaders }),
      );
      if (res.status === 401 || res.status === 403) return { ok: false, kind: "auth" };
      if (!res.ok) return { ok: false, kind: "error" };
      return { ok: true, session: (await res.json()).session };
    },
  });

  const engine = createSyncEngine({
    getStorage,
    setStorage,
    send: async (sessionId: string, batch: Tick[]) => {
      const res = await postEvents(
        new Request("http://test/api/v1/events/sync", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ session_id: sessionId, events: batch }),
        }) as NextRequest,
      );
      const body = await res.json();
      serverResponses.push({ status: res.status, body });
      return res.ok ? { ok: true } : { ok: false, kind: "retry", detail: `${res.status} ${body.error}` };
    },
  });

  // What background.js captureTick does once a shift is active.
  const captureTick = async () => {
    if (store.sessionStatus !== "active") return null;
    const tick: Tick = {
      idempotency_key: crypto.randomUUID(),
      session_id: store.sessionId as string,
      user_id: store.shiftUserId as string,
      event_type: "active_tick",
      timestamp: new Date(Date.now() - 1).toISOString(), // before anything that happens next
    };
    await engine.appendEvent(tick);
    return tick;
  };

  return { store, reconcile, engine, captureTick, serverResponses };
}

const openSessions = () =>
  db.tables.work_sessions.filter((s) => ["active", "paused"].includes(s.status as string));
const dashboardClockIn = () =>
  clockIn(formData({ organizationId: db.orgId }));

describe("dashboard clock-in -> extension activity -> dashboards", () => {
  beforeEach(() => {
    db.tables.work_sessions = [];
    db.tables.activity_events = [];
    db.allowed = true;
  });

  it("the extension picks up a shift started on the dashboard and syncs activity to that exact session", async () => {
    const ext = createExtension();

    // Before: nothing to track, exactly the reported symptom.
    expect(await ext.captureTick()).toBeNull();

    expect(await dashboardClockIn()).toMatchObject({ success: true });
    const dashboardSession = openSessions()[0];

    const outcome = await ext.reconcile();
    expect(outcome).toMatchObject({ changed: true, startedTracking: true });
    expect(ext.store).toMatchObject({
      sessionStatus: "active",
      sessionId: dashboardSession.id,
      organizationId: db.orgId,
    });

    const tick = await ext.captureTick();
    expect(tick).not.toBeNull();
    await ext.engine.drain();

    expect(ext.store.eventQueue).toEqual([]);
    expect(ext.store.lastSyncStatus).toBe("success");
    expect(db.tables.activity_events).toHaveLength(1);
    expect(db.tables.activity_events[0]).toMatchObject({
      session_id: dashboardSession.id, // what the member + manager feeds filter on
      user_id: db.userId,
      organization_id: db.orgId,
      idempotency_key: tick!.idempotency_key,
    });
    expect(ext.serverResponses.at(-1)?.body).toMatchObject({ session_verified: true });
  });

  it("does not duplicate an event that is uploaded twice", async () => {
    const ext = createExtension();
    await dashboardClockIn();
    await ext.reconcile();
    const tick = (await ext.captureTick())!;
    await ext.engine.drain();

    await ext.engine.appendEvent(tick); // same UUID resent after a lost response
    await ext.engine.drain();
    expect(db.tables.activity_events).toHaveLength(1);
  });

  it("keeps offline events on the shift they were recorded in, even after a new dashboard shift", async () => {
    const ext = createExtension();
    await dashboardClockIn();
    await ext.reconcile();
    const first = openSessions()[0].id as string;
    const offlineTick = (await ext.captureTick())!; // not uploaded yet

    // Member clocks out and back in on the dashboard.
    await clockOut(first);
    await dashboardClockIn();
    const second = openSessions()[0].id as string;
    expect(second).not.toBe(first);

    await ext.reconcile();
    expect(ext.store.sessionId).toBe(second);
    const newTick = (await ext.captureTick())!;
    await ext.engine.drain();

    const stored = Object.fromEntries(
      db.tables.activity_events.map((e) => [e.idempotency_key, e.session_id]),
    );
    expect(stored[offlineTick.idempotency_key]).toBe(first);
    expect(stored[newTick.idempotency_key]).toBe(second);
  });

  it("follows clock out and break made on the dashboard", async () => {
    const ext = createExtension();
    await dashboardClockIn();
    await ext.reconcile();
    const id = openSessions()[0].id as string;

    await pauseSession(id);
    await ext.reconcile();
    expect(ext.store.sessionStatus).toBe("paused");
    expect(await ext.captureTick()).toBeNull();

    await clockOut(id);
    await ext.reconcile();
    expect(ext.store).toMatchObject({ sessionStatus: "offline", sessionId: null });
  });

  it("does not wipe a shift the popup started while the lookup was in flight", async () => {
    const ext = createExtension();
    let release!: () => void;
    const reconcile = createSessionReconciler({
      getStorage: async (keys: string[]) =>
        Object.fromEntries(keys.map((k) => [k, structuredClone(ext.store[k])])),
      setStorage: async (items: Record<string, unknown>) => void Object.assign(ext.store, items),
      fetchCurrent: async () => {
        await new Promise<void>((r) => (release = r));
        return { ok: true, session: null }; // answer computed before the clock in
      },
    });
    const pending = reconcile();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    Object.assign(ext.store, { sessionId: "popup-session", sessionStatus: "active", shiftUserId: db.userId });
    release();
    expect((await pending).changed).toBe(false);
    expect(ext.store.sessionId).toBe("popup-session");
  });

  it("keeps the last known state when the server cannot be reached or access is denied", async () => {
    const ext = createExtension();
    await dashboardClockIn();
    await ext.reconcile();
    const before = { ...ext.store };

    db.allowed = false; // e.g. approval withdrawn
    const outcome = await ext.reconcile();
    expect(outcome.result).toMatchObject({ ok: false, kind: "auth" });
    expect(ext.store.sessionId).toBe(before.sessionId);
  });

  it("stores nothing for a shift that is not the caller's", async () => {
    const ext = createExtension();
    await dashboardClockIn();
    await ext.reconcile();
    const foreign = {
      id: crypto.randomUUID(),
      user_id: "99999999-9999-4999-8999-999999999999",
      organization_id: db.orgId,
      status: "active",
    };
    db.tables.work_sessions.push(foreign);

    await ext.engine.appendEvent({
      idempotency_key: crypto.randomUUID(),
      session_id: foreign.id,
      user_id: db.userId,
      event_type: "active_tick",
      timestamp: new Date().toISOString(),
    });
    await ext.engine.drain();

    expect(db.tables.activity_events).toEqual([]);
    expect(ext.store.eventQueue).toEqual([]); // answered 200: no endless retry
    expect(ext.serverResponses.at(-1)).toMatchObject({
      status: 200,
      body: { synced: 0, rejected: 1, session_verified: false },
    });
  });
});

describe("GET /api/v1/sessions/current", () => {
  beforeEach(() => {
    db.tables.work_sessions = [];
    db.allowed = true;
  });

  it("returns null with no open shift and the shift when there is one", async () => {
    const empty = await getCurrentSession(new Request("http://test/x"));
    expect(await empty.json()).toMatchObject({ session: null, attendance: { state: "clocked_out" } });

    await dashboardClockIn();
    const res = await getCurrentSession(new Request("http://test/x"));
    expect((await res.json()).session).toMatchObject({
      sessionId: openSessions()[0].id,
      organizationId: db.orgId,
      status: "active",
    });
  });

  it("does not return other people's or other workspaces' shifts", async () => {
    db.tables.work_sessions.push(
      { id: "a", user_id: "someone-else", organization_id: db.orgId, status: "active", started_at: "2026-01-01" },
      { id: "b", user_id: db.userId, organization_id: "other-org", status: "active", started_at: "2026-01-01" },
    );
    const res = await getCurrentSession(new Request("http://test/x"));
    expect((await res.json()).session).toBeNull();
  });

  it("is refused for accounts that may not track", async () => {
    db.allowed = false;
    const res = await getCurrentSession(new Request("http://test/x"));
    expect(res.status).toBe(403);
  });
});
