import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const root = path.resolve(__dirname, "../..");

interface Ev {
  idempotency_key: string;
  session_id: string;
  user_id: string;
  pad: string;
}
type Result = { ok: true } | { ok: false; kind: string; detail?: string };

const { createSyncEngine, buildSyncBody } = require("../../extension/sync-engine.js") as {
  createSyncEngine: (deps: unknown) => { drain: () => Promise<string> };
  buildSyncBody: (session: string, events: unknown[]) => string;
};

const TOKEN = `h.${Buffer.from(JSON.stringify({ sub: "u" })).toString("base64url")}.s`;
const KB = 1024;
const bytesOf = (session: string, batch: Ev[]) => new TextEncoder().encode(buildSyncBody(session, batch)).length;
const ev = (n: number, size = 100): Ev => ({
  idempotency_key: `k${String(n).padStart(4, "0")}`,
  session_id: "s1",
  user_id: "u",
  pad: "x".repeat(size),
});

/** A server that answers 413 for any request body above `limit` bytes. */
function setup(events: Ev[], limit: number, fail?: (n: number) => Result | null) {
  const store: Record<string, unknown> = { authToken: TOKEN, approvalStatus: "approved", eventQueue: events };
  const requests: { keys: string[]; bytes: number; refused: boolean }[] = [];
  const accepted: Ev[] = [];
  const send = vi.fn(async (session: string, batch: Ev[]): Promise<Result> => {
    const bytes = bytesOf(session, batch);
    const entry = { keys: batch.map((e) => e.idempotency_key), bytes, refused: false };
    requests.push(entry);
    const injected = fail?.(requests.length);
    if (injected) return injected;
    if (bytes > limit) {
      entry.refused = true;
      return { ok: false, kind: "too_large", detail: "413" };
    }
    accepted.push(...batch);
    return { ok: true };
  });
  const engine = createSyncEngine({
    getStorage: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, structuredClone(store[k])])),
    setStorage: async (items: Record<string, unknown>) => void Object.assign(store, structuredClone(items)),
    send,
  });
  const drainAll = async () => {
    let outcome = "more";
    for (let i = 0; i < 200 && outcome === "more"; i++) outcome = await engine.drain();
    return outcome;
  };
  const add = (more: Ev[]) => (store.eventQueue as Ev[]).push(...more);
  return { store, requests, accepted, send, drainAll, add };
}
const queued = (store: Record<string, unknown>) => (store.eventQueue as Ev[]).map((e) => e.idempotency_key);
const keysOf = (evs: Ev[]) => evs.map((e) => e.idempotency_key);

describe("sync engine: byte-sized batches and HTTP 413", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the size it plans is the exact request body, envelope included", async () => {
    // A 50-event batch of 5.1 KB events is 255 KB of events: it only fits the
    // 256 KB budget if the envelope is counted right, so probe both sides.
    const t = setup(Array.from({ length: 50 }, (_, i) => ev(i, 5200)), 10_000_000);
    await t.drainAll();
    for (const r of t.requests) expect(r.bytes).toBeLessThanOrEqual(256 * KB);
    expect(t.requests.length).toBeGreaterThan(1); // it did split by size
    expect(t.requests.reduce((n, r) => n + r.keys.length, 0)).toBe(50);
  });

  it("counts UTF-8 bytes, not characters: multi-byte text still fits the 256 KB budget", async () => {
    const wide = (n: number): Ev => ({ ...ev(n, 0), pad: "\u20ac".repeat(2000) }); // 6 KB each
    const t = setup(Array.from({ length: 50 }, (_, i) => wide(i)), 10_000_000);
    await t.drainAll();
    for (const r of t.requests) expect(r.bytes).toBeLessThanOrEqual(256 * KB);
    expect(t.requests.length).toBeGreaterThan(1);
  });

  it("never exceeds 50 events per request", async () => {
    const t = setup(Array.from({ length: 120 }, (_, i) => ev(i, 10)), 10_000_000);
    await t.drainAll();
    expect(Math.max(...t.requests.map((r) => r.keys.length))).toBe(50);
    expect(t.requests).toHaveLength(3);
  });

  it("mixed 1 KB and 30 KB events against a byte-limited server: nothing lost, order kept, no duplicates", async () => {
    const events = Array.from({ length: 80 }, (_, i) => ev(i, i % 3 === 0 ? 30 * KB : KB));
    const t = setup(events, 100 * KB);
    expect(await t.drainAll()).toBe("idle");
    expect(keysOf(t.accepted)).toEqual(keysOf(events));
    expect(queued(t.store)).toEqual([]);
  });

  it("never sends a body at or above the smallest refused size, and refusals stay few", async () => {
    const events = Array.from({ length: 200 }, (_, i) => ev(i, i % 3 === 0 ? 30 * KB : KB));
    const t = setup(events, 100 * KB);
    await t.drainAll();
    let minRefused = Infinity;
    for (const r of t.requests) {
      expect(r.bytes).toBeLessThan(minRefused);
      if (r.refused) minRefused = Math.min(minRefused, r.bytes);
    }
    expect(t.requests.filter((r) => r.refused).length).toBeLessThanOrEqual(6);
    const accepted = keysOf(t.accepted);
    expect(new Set(accepted).size).toBe(accepted.length);
  });

  it("with a server limit under the budget, it halves down to a size that fits (few refusals)", async () => {
    const t = setup(Array.from({ length: 50 }, (_, i) => ev(i, 4 * KB)), 40 * KB);
    expect(await t.drainAll()).toBe("idle");
    const refusals = t.requests.filter((r) => r.refused).length;
    expect(refusals).toBeGreaterThanOrEqual(1);
    expect(refusals).toBeLessThanOrEqual(5); // 200 -> 100 -> 50 KB, then a probe or two
    expect(t.accepted).toHaveLength(50);
  });

  it("100 small events after a refusal go out in about two requests", async () => {
    const t = setup(Array.from({ length: 40 }, (_, i) => ev(i, 20 * KB)), 100 * KB);
    await t.drainAll();
    expect(t.requests.some((r) => r.refused)).toBe(true);
    const before = t.requests.length;
    t.add(Array.from({ length: 100 }, (_, i) => ev(1000 + i, 200)));
    expect(await t.drainAll()).toBe("idle");
    const after = t.requests.slice(before);
    expect(after.length).toBeLessThanOrEqual(3);
    expect(after.some((r) => r.refused)).toBe(false);
  });

  it("recovers gradually but stops probing once the limit is known closely", async () => {
    const t = setup(Array.from({ length: 600 }, (_, i) => ev(i, 8 * KB)), 150 * KB);
    expect(await t.drainAll()).toBe("idle");
    expect(t.requests.filter((r) => r.refused).length).toBeLessThanOrEqual(5);
    expect(t.accepted).toHaveLength(600);
    const lastTen = t.requests.slice(-10);
    expect(lastTen.every((r) => !r.refused)).toBe(true);
  });

  it("drops one event too big for the server, keeps the others, and the next batch has the full budget", async () => {
    const events = [ev(0), ev(1), ev(2, 50 * KB), ev(3), ev(4)];
    const t = setup(events, 10 * KB);
    expect(await t.drainAll()).toBe("idle");
    expect(keysOf(t.accepted)).toEqual(["k0000", "k0001", "k0003", "k0004"]);
    expect(t.requests.filter((r) => r.keys.length === 1 && r.keys[0] === "k0002")).toHaveLength(1);
    // budget restored: 60 small events go out as 50 + 10
    const before = t.requests.length;
    t.add(Array.from({ length: 60 }, (_, i) => ev(100 + i, 50)));
    await t.drainAll();
    expect(t.requests.slice(before).map((r) => r.keys.length)).toEqual([50, 10]);
  });

  it("an event over the server's 2 MB limit is dropped without a request, and later events still go", async () => {
    const t = setup([ev(0), ev(1, 2.5 * 1024 * KB), ev(2)], 10_000_000);
    expect(await t.drainAll()).toBe("idle");
    expect(keysOf(t.accepted)).toEqual(["k0000", "k0002"]);
    expect(t.requests.some((r) => r.keys.includes("k0001"))).toBe(false);
  });

  it("an event of 1 MB (over the budget, under the limit) is attempted alone and accepted", async () => {
    const t = setup([ev(0), ev(1, 1024 * KB), ev(2)], 2 * 1024 * KB);
    await t.drainAll();
    expect(keysOf(t.accepted)).toEqual(["k0000", "k0001", "k0002"]);
    expect(t.requests.find((r) => r.keys.includes("k0001"))!.keys).toEqual(["k0001"]);
  });

  it("a head oversized event does not block the rest", async () => {
    const t = setup([ev(0, 50 * KB), ...Array.from({ length: 30 }, (_, i) => ev(i + 1, 100))], 10 * KB);
    expect(await t.drainAll()).toBe("idle");
    expect(t.accepted).toHaveLength(30);
    expect(t.send.mock.calls.length).toBeLessThan(10);
  });

  it("a 413 is not a failure: no backoff is applied", async () => {
    const t = setup([ev(0), ev(1, 50 * KB), ev(2)], 10 * KB);
    await t.drainAll();
    expect(t.accepted).toHaveLength(2);
    expect(await t.drainAll()).toBe("idle");
  });

  it("transient failures still back off and keep every event queued", async () => {
    for (const kind of ["retry", "offline"]) {
      const events = [ev(0), ev(1)];
      const t = setup(events, 10 * KB, (n) => (n === 1 ? { ok: false, kind } : null));
      expect(await t.drainAll()).toBe("retry");
      expect(queued(t.store)).toEqual(["k0000", "k0001"]);
      vi.runOnlyPendingTimers();
      expect(await t.drainAll()).toBe("idle");
      expect(keysOf(t.accepted)).toEqual(["k0000", "k0001"]);
    }
  });

  it("a mid-way transient failure after a split keeps the unsent events", async () => {
    const events = Array.from({ length: 8 }, (_, i) => ev(i, KB));
    const t = setup(events, 4.5 * KB, (n) => (n === 3 ? { ok: false, kind: "retry" } : null));
    expect(await t.drainAll()).toBe("retry");
    const sent = keysOf(t.accepted);
    expect(sent.length).toBeGreaterThan(0);
    expect([...sent, ...queued(t.store)]).toEqual(keysOf(events)); // nothing lost, none twice, in order
  });
});

describe("captureTick (the real background.js)", () => {
  function loadBackground(
    tabUrl: string,
    opts: { store?: Record<string, unknown>; fetch?: (url: string, init: RequestInit) => Promise<Response> } = {},
  ) {
    const store: Record<string, unknown> = {
      approvalStatus: "approved",
      sessionStatus: "active",
      sessionId: "s1",
      shiftUserId: "u",
      authToken: TOKEN,
      organizationId: "o1",
      eventQueue: [],
      ...opts.store,
    };
    // Any chrome API the file touches at load that the test does not model is a no-op.
    const noop: unknown = new Proxy(function () {}, {
      get: () => noop,
      apply: () => undefined,
    });
    const chrome = new Proxy(
      {
        storage: {
          local: {
            get: (keys: string[], cb: (v: unknown) => void) =>
              cb(Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((k) => [k, structuredClone(store[k])]))),
            set: (items: Record<string, unknown>, cb: () => void) => (Object.assign(store, structuredClone(items)), cb?.()),
          },
          onChanged: noop,
        },
        tabs: {
          query: (_q: unknown, cb: (t: unknown[]) => void) => cb([{ url: tabUrl, title: "A page" }]),
          onActivated: noop,
          onUpdated: noop,
        },
        idle: { queryState: (_s: number, cb: (v: string) => void) => cb("active"), onStateChanged: noop, setDetectionInterval: noop },
        runtime: { onInstalled: noop, onStartup: noop, onMessage: noop },
        alarms: { get: noop, create: noop, onAlarm: noop },
      },
      { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : noop) },
    );
    const context: Record<string, unknown> = {
      chrome, console, URL, crypto, Date, JSON, Math, Promise, queueMicrotask, TextEncoder, atob, Response,
      setTimeout: () => 0, clearTimeout: () => {},
      fetch: opts.fetch ?? (async () => { throw new Error("offline"); }),
    };
    context.self = context;
    context.importScripts = (file: string) =>
      vm.runInContext(fs.readFileSync(path.join(root, "extension", file), "utf8"), context);
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(root, "extension/background.js"), "utf8"), context);
    return {
      store,
      captureTick: context.captureTick as (reason?: string) => Promise<void>,
      verifyAccount: context.verifyAccount as () => Promise<{ status: string | null }>,
    };
  }

  it("captures app, title and host name from the tab and never puts the address in the tick", async () => {
    const url = "https://docs.example.com/private/path?token=SECRET" + "a".repeat(100_000);
    const { store, captureTick } = loadBackground(url);
    await captureTick("test");
    const [tick] = store.eventQueue as {
      payload: Record<string, unknown>;
      app_name: string;
      window_title: string;
      event_type: string;
      idempotency_key: string;
      session_id: string;
    }[];
    expect(tick.payload).toEqual({ domain: "docs.example.com", reason: "test" });
    expect(JSON.stringify(tick)).not.toMatch(/SECRET|private\/path/);
    expect(tick.event_type).toBe("active_tick");
    expect(tick.app_name).toBe("Example");
    expect(tick.window_title).toBeTruthy();
    expect(tick.session_id).toBe("s1");
    expect(tick.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  });

  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const approvedStatus = { authenticated: true, status: "approved", canTrack: true, userId: "u", email: "a@b.c", organizationId: "o1" };
  const queue = [{ idempotency_key: "k1" }, { idempotency_key: "k2" }];

  it("an unapproved account records no ticks", async () => {
    const { store, captureTick } = loadBackground("https://example.com/", { store: { approvalStatus: "pending" } });
    await captureTick("test");
    expect(store.eventQueue).toEqual([]);
  });

  it("the worker's own check keeps a pending account blocked, with the connection kept", async () => {
    const { store, captureTick, verifyAccount } = loadBackground("https://example.com/", {
      store: { authToken: TOKEN, refreshToken: "rt", approvalStatus: "approved" },
      fetch: async () => reply({ authenticated: true, status: "pending", canTrack: false, userId: "u" }),
    });
    expect(await verifyAccount()).toMatchObject({ status: "pending" });
    expect(store).toMatchObject({ approvalStatus: "pending", authToken: TOKEN, sessionStatus: "active" });
    await captureTick("test");
    expect(store.eventQueue).toEqual([]);
  });

  describe("the worker's real account check after the access token expired", () => {
    const expired = { authToken: "old", refreshToken: "rt0", tokenExpiresAt: 1, eventQueue: queue };

    it("refreshes, stays connected and keeps the queue", async () => {
      const seen: string[] = [];
      const { store, verifyAccount } = loadBackground("https://example.com/", {
        store: expired,
        fetch: async (url, init) => {
          seen.push(url.replace(/^.*\/api/, "/api"));
          if (url.endsWith("/extension/refresh"))
            return reply({ accessToken: "new", refreshToken: "rt1", expiresAt: 4_000_000_000 });
          const bearer = (init.headers as Record<string, string>).Authorization;
          return reply(bearer === "Bearer new" ? approvedStatus : { authenticated: false, status: "unauthenticated" });
        },
      });
      expect(await verifyAccount()).toMatchObject({ status: "approved" });
      expect(store).toMatchObject({ authToken: "new", refreshToken: "rt1", tokenExpiresAt: 4_000_000_000, approvalStatus: "approved" });
      expect(store.eventQueue).toEqual(queue);
      expect(seen.filter((u) => u.endsWith("/refresh"))).toHaveLength(1);
    });

    it("keeps everything when the refresh endpoint answers 503", async () => {
      const { store, verifyAccount } = loadBackground("https://example.com/", {
        store: expired,
        fetch: async (url) =>
          url.endsWith("/extension/refresh") ? reply({ code: "temporary" }, 503) : reply({ authenticated: false }),
      });
      expect(await verifyAccount()).toEqual({ status: null });
      expect(store).toMatchObject({ authToken: "old", refreshToken: "rt0" });
      expect(store.eventQueue).toEqual(queue);
    });

    it("keeps everything when the network is down", async () => {
      const { store, verifyAccount } = loadBackground("https://example.com/", { store: expired });
      expect(await verifyAccount()).toEqual({ status: null });
      expect(store).toMatchObject({ authToken: "old", refreshToken: "rt0" });
    });

    it("clears only the tokens when the refresh token is refused, and keeps the queue", async () => {
      const { store, verifyAccount } = loadBackground("https://example.com/", {
        store: expired,
        fetch: async (url) =>
          url.endsWith("/extension/refresh") ? reply({ code: "reauthorize" }, 401) : reply({ authenticated: false }),
      });
      expect(await verifyAccount()).toEqual({ status: "unauthenticated" });
      expect(store).toMatchObject({ authToken: "", refreshToken: "", approvalStatus: "unknown" });
      expect(store.eventQueue).toEqual(queue);
    });
  });
});
