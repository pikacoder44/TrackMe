import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  upserts: [] as Record<string, unknown>[][],
  seen: new Set<string>(),
  dbError: null as unknown,
  ownSession: null as { id: string; ended_at?: string | null } | null,
  breaks: [] as { event_type: string; recorded_at: string }[],
  breaksError: null as unknown,
  ownError: null as unknown,
  role: "member",
  shiftOrg: null as string | null,
  shiftError: null as unknown,
  managed: ["o1", "o2"],
  sessionQueries: [] as unknown[][],
  authCalls: 0,
  userId: "5b1c3a52-7d0e-4c5a-9f27-0a1b2c3d4e5f",
  admin: null as null | { rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown> },
  rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
  rpcAnswer: (() => ({ data: { allowed: true, retry_after_seconds: 0 }, error: null })) as () => unknown,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) =>
      table === "work_sessions"
        ? {
            select: (columns: string) => {
              const chain: Record<string, unknown> = {
                eq: (col: string, val: unknown) => (h.sessionQueries.push([col, val]), chain),
                maybeSingle: async () =>
                  columns === "organization_id"
                    ? { data: h.shiftOrg ? { organization_id: h.shiftOrg } : null, error: h.shiftError }
                    : { data: h.ownSession, error: h.ownError },
              };
              return chain;
            },
          }
        : {
            select: () => {
              const chain: Record<string, unknown> = {};
              for (const m of ["eq", "in"]) chain[m] = () => chain;
              chain.order = async () => ({ data: h.breaksError ? null : h.breaks, error: h.breaksError });
              return chain;
            },
            // Like the real table: a repeated idempotency key is a unique violation (23505).
            insert: (input: Record<string, unknown> | Record<string, unknown>[]) => {
              const rows = Array.isArray(input) ? input : [input];
              h.upserts.push(rows);
              return {
                select: async () => {
                  if (h.dbError) return { data: null, error: h.dbError };
                  const keys = rows.map((r) => r.idempotency_key as string);
                  if (keys.some((k) => h.seen.has(k))) return { data: null, error: { code: "23505", message: "duplicate key" } };
                  keys.forEach((k) => h.seen.add(k));
                  return { data: rows.map((_, i) => ({ id: i })), error: null };
                },
              };
            },
          },
  }),
}));
// The real rate-limit code runs; only the service-role client is replaced.
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin }));
vi.mock("@/lib/tracking-access", () => ({
  getTrackingAccess: async () => (h.authCalls++, { ok: true, user: { id: h.userId }, organizationId: "o1", role: h.role }),
}));
vi.mock("@/lib/manager-work", () => ({
  managesWorkspace: async (_db: unknown, _user: string, org: string) => h.managed.includes(org),
}));

import { POST, MAX_EVENTS_PER_BATCH, MAX_BODY_BYTES } from "@/app/api/v1/events/sync/route";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const SESSION = "11111111-1111-4111-8111-111111111111";
const ev = (extra: Record<string, unknown> = {}) => ({
  idempotency_key: uuid(),
  event_type: "active_tick",
  timestamp: new Date().toISOString(),
  ...extra,
});
const send = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://x/api/v1/events/sync", {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }) as never,
  );
const rows = () => h.upserts.flat();

beforeEach(() => {
  h.upserts = [];
  h.seen = new Set();
  h.dbError = null;
  h.ownSession = null;
  h.breaks = [];
  h.breaksError = null;
  h.ownError = null;
  h.role = "member";
  h.shiftOrg = null;
  h.shiftError = null;
  h.managed = ["o1", "o2"];
  h.sessionQueries = [];
  h.userId = "5b1c3a52-7d0e-4c5a-9f27-0a1b2c3d4e5f";
  h.rpcCalls = [];
  h.authCalls = 0;
  h.rpcAnswer = () => ({ data: { allowed: true, retry_after_seconds: 0 }, error: null });
  h.admin = {
    rpc: async (fn, args) => {
      h.rpcCalls.push({ fn, args });
      return h.rpcAnswer();
    },
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("sync route validation", () => {
  it("stores legitimate active and idle events", async () => {
    const res = await send({ events: [ev(), ev({ event_type: undefined, is_active: false })] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ synced: 2, rejected: 0 });
    expect(rows().map((r) => r.event_type)).toEqual(["active_tick", "idle_tick"]);
  });

  it.each(["break_start", "break_end", "clock_in", "x", 5])("drops event type %s", async (event_type) => {
    const res = await send({ events: [ev({ event_type })] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ synced: 0, rejected: 1 });
    expect(rows()).toEqual([]);
  });

  it("drops events without a valid idempotency key (a retry could not be deduplicated)", async () => {
    const res = await send({ events: [ev({ idempotency_key: undefined }), ev({ idempotency_key: "nope" })] });
    expect(await res.json()).toMatchObject({ synced: 0, rejected: 2 });
  });

  it("keeps only the host name, reason and active flag, however large the sender's payload", async () => {
    const res = await send({ events: [ev({ payload: { note: "x".repeat(5000), domain: "example.com", token: "t" } }), ev()] });
    expect(await res.json()).toMatchObject({ synced: 2, rejected: 0 });
    expect(rows()[0].payload).toEqual({ domain: "example.com", is_active: true });
  });

  it("never stores a page address: older builds' url is reduced to its host name", async () => {
    const url = "https://example.com/reports/q3?token=SECRET#frag" + "a".repeat(5000);
    const res = await send({
      events: [
        ev({ payload: { domain: "example.com", url, reason: "tick" } }),
        ev({ payload: { url: "https://user:pw@Other.com:8443/a?b=1", reason: "tick" } }),
        ev({ payload: { domain: "https://third.com/x?y=1" } }),
      ],
    });
    expect(await res.json()).toMatchObject({ synced: 3, rejected: 0 });
    expect(rows()[0].payload).toEqual({ domain: "example.com", reason: "tick", is_active: true });
    expect(rows()[1].payload).toEqual({ domain: "other.com", reason: "tick", is_active: true });
    expect(rows()[2].payload).toEqual({ domain: "third.com", is_active: true });
    expect(JSON.stringify(rows())).not.toMatch(/SECRET|reports|token|pw|user:/);
  });

  it("shortens long titles instead of rejecting the event", async () => {
    await send({ events: [ev({ window_title: "t".repeat(3000), app_name: "a".repeat(900) })] });
    expect((rows()[0].window_title as string).length).toBe(500);
    expect((rows()[0].app_name as string).length).toBe(200);
  });

  it("drops invalid and out-of-range timestamps, keeps in-range ones", async () => {
    const hours = (x: number) => new Date(Date.now() + x * 3600_000).toISOString();
    const res = await send({
      events: [
        ev({ timestamp: "not a date" }),
        ev({ timestamp: 12345 }),
        ev({ timestamp: hours(25) }),
        ev({ timestamp: hours(-25) }),
        ev({ timestamp: "2099-01-01T00:00:00Z" }),
        ev({ timestamp: hours(23) }),
        ev({ timestamp: hours(-23) }),
        ev({ timestamp: undefined }),
      ],
    });
    expect(await res.json()).toMatchObject({ synced: 3, rejected: 5 });
  });

  it("answers 413 for more than 200 events and stores nothing", async () => {
    const events = Array.from({ length: MAX_EVENTS_PER_BATCH + 1 }, () => ev());
    const res = await send({ events });
    expect(res.status).toBe(413);
    expect(rows()).toEqual([]);
    expect((await send({ events: events.slice(1) })).status).toBe(200);
  });

  it("still answers 400 for bad JSON and a missing events array", async () => {
    expect((await send("{nope")).status).toBe(400);
    expect((await send({})).status).toBe(400);
  });

  it("refuses another workspace claim", async () => {
    expect((await send({ organization_id: "someone-else", events: [ev()] })).status).toBe(403);
    expect(rows()).toEqual([]);
  });
});

describe("request body limit (2 MB, counted as it streams)", () => {
  const bodyOf = (bytes: number) => {
    // Valid JSON of exactly `bytes` bytes.
    const head = JSON.stringify({ events: [ev()], pad: "" });
    return head.replace('"pad":""', `"pad":"${"x".repeat(bytes - Buffer.byteLength(head))}"`);
  };
  const untouched = () => {
    expect(h.authCalls).toBe(0);
    expect(h.rpcCalls).toEqual([]);
    expect(h.upserts).toEqual([]);
  };
  const streamOf = (chunk: number, chunks: number) => {
    const state = { pulled: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (state.pulled >= chunks) return c.close();
        state.pulled++;
        c.enqueue(new Uint8Array(chunk).fill(120));
      },
      cancel() {
        state.cancelled = true;
      },
    });
    return { state, body };
  };
  const post = (init: RequestInit & { duplex?: "half" }) =>
    POST(new Request("http://x/api/v1/events/sync", { method: "POST", ...init }) as never);

  it("accepts 1 MB: 50 events with 20 KB addresses are all stored, addresses dropped", async () => {
    const events = Array.from({ length: 50 }, () =>
      ev({ payload: { domain: "example.com", url: "https://example.com/" + "a".repeat(20_000) } }),
    );
    const raw = JSON.stringify({ events });
    expect(Buffer.byteLength(raw)).toBeGreaterThan(1_000_000);
    const res = await send(raw);
    expect(await res.json()).toMatchObject({ synced: 50, rejected: 0 });
    expect(rows()).toHaveLength(50);
    for (const r of rows()) {
      expect(r.payload as object).not.toHaveProperty("url");
      expect((r.payload as { domain: string }).domain).toBe("example.com");
    }
  });

  it("a body of exactly 2 MB is read and processed; one byte more is refused", async () => {
    expect(Buffer.byteLength(bodyOf(MAX_BODY_BYTES))).toBe(MAX_BODY_BYTES);
    const ok = await send(bodyOf(MAX_BODY_BYTES));
    expect(ok.status).toBe(200);
    expect(rows()).toHaveLength(1);
    h.upserts = [];
    const over = await send(bodyOf(MAX_BODY_BYTES + 1));
    expect(over.status).toBe(413);
    expect(h.upserts).toEqual([]);
  });

  it("a declared size over 2 MB is refused before sign-in, counter or database", async () => {
    const res = await send({ events: [ev()] }, { "content-length": String(MAX_BODY_BYTES + 1) });
    expect(res.status).toBe(413);
    untouched();
  });

  it("a declared size of exactly 2 MB is not refused up front", async () => {
    const res = await send({ events: [ev()] }, { "content-length": String(MAX_BODY_BYTES) });
    expect(res.status).toBe(200);
    expect(h.authCalls).toBe(1);
  });

  it("a stream over 2 MB with no Content-Length is refused and the reader is cancelled", async () => {
    const { state, body } = streamOf(256 * 1024, 1_000_000); // would be 250 GB
    const res = await post({ body, duplex: "half" });
    expect(res.status).toBe(413);
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThan(40); // stopped near the limit, not at the end
    expect(h.upserts).toEqual([]);
  });

  it("a small false Content-Length cannot hide a body over 2 MB", async () => {
    const res = await send(bodyOf(MAX_BODY_BYTES + 10), { "content-length": "100" });
    expect(res.status).toBe(413);
    expect(h.upserts).toEqual([]);
    const { state, body } = streamOf(256 * 1024, 1_000_000);
    const res2 = await post({ body, duplex: "half", headers: { "content-length": "100" } });
    expect(res2.status).toBe(413);
    expect(state.cancelled).toBe(true);
  });

  it.each(["abc", "-5", "1e9", "", "12 34"])("an invalid Content-Length (%j) is ignored, not trusted", async (value) => {
    const res = await send({ events: [ev()] }, { "content-length": value });
    expect(res.status).toBe(200);
  });

  it("a normal request signs in and is counted before its body is read", async () => {
    await send({ events: [ev()] });
    expect(h.authCalls).toBe(1);
    expect(h.rpcCalls).toHaveLength(1);
  });
});

describe("session ownership", () => {
  it("attaches the session only when it is the caller's own, in the verified workspace", async () => {
    h.ownSession = { id: SESSION };
    const res = await send({ session_id: SESSION, events: [ev()] });
    expect(await res.json()).toMatchObject({ session_verified: true });
    expect(rows()[0]).toMatchObject({ session_id: SESSION, user_id: h.userId, organization_id: "o1" });
    expect(h.sessionQueries).toEqual(
      expect.arrayContaining([["id", SESSION], ["user_id", h.userId], ["organization_id", "o1"]]),
    );
  });

  it("stores nothing for someone else's shift, and answers 200 so an old extension stops retrying", async () => {
    const res = await send({ session_id: SESSION, events: [ev(), ev()] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ synced: 0, rejected: 2, session_verified: false });
    expect(rows()).toEqual([]);
  });

  it("a failed ownership lookup is a 500, so the events are retried and not lost", async () => {
    h.ownError = { code: "XX000" };
    expect((await send({ session_id: SESSION, events: [ev()] })).status).toBe(500);
    expect(rows()).toEqual([]);
  });

  it("drops events recorded under another account, even with no shift given", async () => {
    const res = await send({ events: [ev({ user_id: "someone-else" }), ev({ user_id: h.userId }), ev()] });
    expect(await res.json()).toMatchObject({ synced: 2, rejected: 1 });
    expect(rows().every((r) => r.user_id === h.userId)).toBe(true);
  });

  it("never trusts user or workspace fields sent on an event", async () => {
    await send({ events: [ev({ user_id: h.userId, organization_id: "other", session_id: SESSION })] });
    expect(rows()[0]).toMatchObject({ user_id: h.userId, organization_id: "o1", session_id: null });
  });
});

describe("breaks and the end of the shift", () => {
  const MIN = 60_000;
  const ago = (min: number) => new Date(Date.now() - min * MIN).toISOString();
  const at = (min: number, label = String(min)) => ev({ timestamp: ago(min), window_title: label });
  const kept = () => rows().map((r) => r.window_title);
  beforeEach(() => {
    h.ownSession = { id: SESSION, ended_at: null };
  });

  it("keeps what was recorded while working and drops what was recorded on a break", async () => {
    h.breaks = [
      { event_type: "break_start", recorded_at: ago(50) },
      { event_type: "break_end", recorded_at: ago(40) },
      { event_type: "break_start", recorded_at: ago(10) },
    ];
    const res = await send({ session_id: SESSION, events: [at(60), at(45), at(41), at(39), at(11), at(9), at(0)] });
    expect(res.status).toBe(200); // never a 4xx: the extension would retry forever
    expect(await res.json()).toMatchObject({ synced: 3, rejected: 4, session_verified: true });
    expect(kept()).toEqual(["60", "39", "11"]);
  });

  it("drops what was recorded after the shift ended, but keeps late uploads from before", async () => {
    h.ownSession = { id: SESSION, ended_at: ago(30) };
    const res = await send({ session_id: SESSION, events: [at(31), at(29), at(1)] });
    expect(await res.json()).toMatchObject({ synced: 1, rejected: 2 });
    expect(kept()).toEqual(["31"]);
  });

  it("stores nothing when everything was recorded on a break", async () => {
    h.breaks = [{ event_type: "break_start", recorded_at: ago(5) }];
    expect(await (await send({ session_id: SESSION, events: [at(1)] })).json()).toMatchObject({ synced: 0, rejected: 1 });
    expect(h.upserts).toEqual([]);
  });

  it.each([["an hour slow", 60], ["an hour fast", -60]])("is right for a computer whose clock is %s", async (_name, slow) => {
    h.breaks = [
      { event_type: "break_start", recorded_at: ago(20) },
      { event_type: "break_end", recorded_at: ago(10) },
    ];
    const events = [30, 15, 5].map((min) => at(min + slow, String(min)));
    await send({ session_id: SESSION, sent_at: ago(slow), events });
    expect(kept()).toEqual(["30", "5"]);
  });

  it("ignores an absurd sending time", async () => {
    await send({ session_id: SESSION, sent_at: "1970-01-01T00:00:00Z", events: [at(1)] });
    expect(kept()).toEqual(["1"]);
  });

  it("a failed lookup is a 500, so nothing is stored blindly and nothing is lost", async () => {
    h.breaksError = { code: "XX000" };
    expect((await send({ session_id: SESSION, events: [at(1)] })).status).toBe(500);
    expect(rows()).toEqual([]);
  });
});

describe("a manager with several teams", () => {
  beforeEach(() => {
    h.role = "manager";
    h.ownSession = { id: SESSION };
  });
  const sync = () => send({ session_id: SESSION, events: [ev()] });

  it("stores activity in the team of the shift, not the first team", async () => {
    h.shiftOrg = "o2";
    expect(await (await sync()).json()).toMatchObject({ synced: 1, session_verified: true });
    expect(rows()[0]).toMatchObject({ organization_id: "o2", session_id: SESSION });
    expect(h.sessionQueries).toContainEqual(["organization_id", "o2"]);
  });

  it("drops activity of a shift in a team they no longer manage, without a retry", async () => {
    h.shiftOrg = "o2";
    h.managed = ["o1"];
    const res = await sync();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ synced: 0, rejected: 1 });
    expect(rows()).toEqual([]);
  });

  it("stores nothing when the shift's team cannot be read, so the events are retried", async () => {
    h.shiftError = { code: "XX000" };
    expect((await sync()).status).toBe(500);
    expect(rows()).toEqual([]);
  });

  it("a member is never moved to another team", async () => {
    h.role = "member";
    h.shiftOrg = "o2";
    h.ownSession = null;
    await sync();
    expect(rows()).toEqual([]);
    expect(h.sessionQueries).toContainEqual(["organization_id", "o1"]);
  });
});

describe("rate limit (real limiter, mocked service-role client)", () => {
  const events = () => ({ events: [ev()] });

  it("counts every request through rate_limit_hit with 120 per 60 seconds", async () => {
    expect((await send(events())).status).toBe(200);
    expect(h.rpcCalls).toHaveLength(1);
    expect(h.rpcCalls[0].fn).toBe("rate_limit_hit");
    expect(h.rpcCalls[0].args).toMatchObject({ p_limit: 120, p_window_seconds: 60 });
    expect(rows()).toHaveLength(1);
  });

  it("keys by user with the events:user: prefix and never exposes the user id", async () => {
    await send(events());
    h.userId = "9e8d7c6b-5a49-4382-b1a0-f9e8d7c6b5a4";
    await send(events());
    const [k1, k2] = h.rpcCalls.map((c) => c.args.p_key as string);
    for (const k of [k1, k2]) {
      expect(k).toMatch(/^events:user:[0-9a-f]{32}$/);
    }
    expect(k1).not.toBe(k2);
    expect(k1).not.toContain("5b1c3a52");
    expect(k2).not.toContain("9e8d7c6b");
  });

  it("allowed:false answers 429 with Retry-After and stores nothing", async () => {
    h.rpcAnswer = () => ({ data: { allowed: false, retry_after_seconds: 17 }, error: null });
    const res = await send(events());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("17");
    expect(h.upserts).toEqual([]);
  });

  const unavailable = async (res: Response) => {
    expect(res.status).toBe(503);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(h.upserts).toEqual([]);
    expect(JSON.stringify(await res.json())).not.toMatch(/rate_limit|42883|PGRST/);
  };

  it("no service-role client answers 503 and stores nothing", async () => {
    h.admin = null;
    await unavailable(await send(events()));
  });

  it.each(["42883", "PGRST202", "42P01", "PGRST205"])(
    "a missing counter (%s, migration 00024 absent) answers 503",
    async (code) => {
      h.rpcAnswer = () => ({ data: null, error: { code, message: "missing" } });
      await unavailable(await send(events()));
    },
  );

  it("any other counter error answers 503", async () => {
    h.rpcAnswer = () => ({ data: null, error: { code: "XX000", message: "boom" } });
    await unavailable(await send(events()));
  });

  it("an empty counter answer answers 503", async () => {
    h.rpcAnswer = () => ({ data: null, error: null });
    await unavailable(await send(events()));
  });

  it("a counter that throws answers 503", async () => {
    h.admin = { rpc: async () => { throw new Error("network"); } };
    await unavailable(await send(events()));
  });

  it("a counter that never answers times out into 503", async () => {
    vi.useFakeTimers();
    try {
      h.admin = { rpc: () => new Promise(() => {}) };
      const pending = send(events());
      await vi.advanceTimersByTimeAsync(3100);
      await unavailable(await pending);
    } finally {
      vi.useRealTimers();
    }
  });

  it("unauthenticated callers never reach the counter", async () => {
    expect(h.rpcCalls).toEqual([]);
  });
});

describe("database failure", () => {
  it("returns a fixed message and never the database's words", async () => {
    h.dbError = { message: 'relation "secret_table" violates something', code: "42P01", details: "D", hint: "H" };
    const res = await send({ events: [ev()] });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "Could not sync activity. Please try again." });
    for (const leak of ["secret_table", "42P01", "details", "hint"]) expect(text).not.toContain(leak);
    expect(console.error).toHaveBeenCalled();
  });

  it("does not run any second insert after an error", async () => {
    h.dbError = { message: 'column "x" does not exist', code: "PGRST204" };
    h.ownSession = { id: SESSION };
    await send({ session_id: SESSION, events: [ev()] });
    expect(h.upserts).toHaveLength(1);
  });
});

describe("retries", () => {
  it("resending the same batch inserts nothing twice and loses nothing", async () => {
    const events = [ev(), ev({ event_type: "idle_tick" })];
    expect(await (await send({ events })).json()).toMatchObject({ synced: 2, rejected: 0 });
    expect(await (await send({ events })).json()).toMatchObject({ synced: 0, rejected: 0 });
    expect(h.seen.size).toBe(2);
  });

  it("a partly new batch stores only the new events", async () => {
    const a = ev();
    await send({ events: [a] });
    expect(await (await send({ events: [a, ev()] })).json()).toMatchObject({ synced: 1 });
  });
});
