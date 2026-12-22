import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  upserts: [] as Record<string, unknown>[][],
  seen: new Set<string>(),
  dbError: null as unknown,
  ownSession: null as { id: string } | null,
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
            select: () => {
              const calls: unknown[] = [];
              const chain: Record<string, unknown> = {
                eq: (col: string, val: unknown) => (calls.push([col, val]), h.sessionQueries.push([col, val]), chain),
                maybeSingle: async () => ({ data: h.ownSession }),
              };
              return chain;
            },
          }
        : {
            // Like ON CONFLICT DO NOTHING: only unseen keys come back.
            upsert: (rows: Record<string, unknown>[]) => {
              h.upserts.push(rows);
              return {
                select: async () => {
                  if (h.dbError) return { data: null, error: h.dbError };
                  const fresh = rows.filter((r) => !h.seen.has(r.idempotency_key as string));
                  fresh.forEach((r) => h.seen.add(r.idempotency_key as string));
                  return { data: fresh.map((_, i) => ({ id: i })), error: null };
                },
              };
            },
          },
  }),
}));
// The real rate-limit code runs; only the service-role client is replaced.
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin }));
vi.mock("@/lib/tracking-access", () => ({
  getTrackingAccess: async () => (h.authCalls++, { ok: true, user: { id: h.userId }, organizationId: "o1" }),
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

  it("drops a payload that is oversized for a reason other than the address, and keeps the rest of the batch", async () => {
    const res = await send({ events: [ev({ payload: { note: "x".repeat(5000) } }), ev()] });
    expect(await res.json()).toMatchObject({ synced: 1, rejected: 1 });
  });

  it("keeps a tick whose tab address is huge, with a cut address, and keeps its siblings", async () => {
    const url = "https://example.com/" + "a".repeat(5000);
    const res = await send({
      events: [
        ev({ payload: { domain: "example.com", url, reason: "tick" } }),
        ev({ payload: { domain: "other.com", url: "https://other.com/", reason: "tick" } }),
      ],
    });
    expect(await res.json()).toMatchObject({ synced: 2, rejected: 0 });
    expect(rows()[0].payload).toEqual({ domain: "example.com", url: url.slice(0, 500), reason: "tick" });
    expect(rows()[1].payload).toEqual({ domain: "other.com", url: "https://other.com/", reason: "tick" });
  });

  it("removes the address when cutting it is not enough, and still rejects other oversized payloads", async () => {
    const res = await send({
      events: [
        ev({ payload: { domain: "example.com", url: "u".repeat(6000), note: "n".repeat(3800) } }),
        ev({ payload: { domain: "x", note: "n".repeat(5000) } }),
        ev(),
      ],
    });
    expect(await res.json()).toMatchObject({ synced: 2, rejected: 1 });
    expect(rows()[0].payload).toEqual({ domain: "example.com", note: "n".repeat(3800) });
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

  it("accepts 1 MB: 50 events with 20 KB addresses are all stored, addresses cut", async () => {
    const events = Array.from({ length: 50 }, () =>
      ev({ payload: { domain: "example.com", url: "https://example.com/" + "a".repeat(20_000) } }),
    );
    const raw = JSON.stringify({ events });
    expect(Buffer.byteLength(raw)).toBeGreaterThan(1_000_000);
    const res = await send(raw);
    expect(await res.json()).toMatchObject({ synced: 50, rejected: 0 });
    expect(rows()).toHaveLength(50);
    for (const r of rows()) {
      expect((r.payload as { url: string }).url).toHaveLength(500);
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

  it("stores events without a session when it is not the caller's", async () => {
    h.ownSession = null;
    const res = await send({ session_id: SESSION, events: [ev()] });
    expect(await res.json()).toMatchObject({ synced: 1, session_verified: false });
    expect(rows()[0].session_id).toBeNull();
  });

  it("never trusts user or workspace fields sent on an event", async () => {
    await send({ events: [ev({ user_id: "victim", organization_id: "other", session_id: SESSION })] });
    expect(rows()[0]).toMatchObject({ user_id: h.userId, organization_id: "o1", session_id: null });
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
    expect(rows().slice(0, 2).map((r) => r.idempotency_key)).toEqual(rows().slice(2).map((r) => r.idempotency_key));
  });

  it("a partly new batch stores only the new events", async () => {
    const a = ev();
    await send({ events: [a] });
    expect(await (await send({ events: [a, ev()] })).json()).toMatchObject({ synced: 1 });
  });
});
