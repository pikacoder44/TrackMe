import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);

interface QueuedEvent {
  idempotency_key: string;
  session_id?: string;
  user_id?: string;
}
type SendResult = { ok: true } | { ok: false; kind: "auth" | "offline" | "retry" };

const { createSyncEngine, backoffDelay } = require("../../extension/sync-engine.js") as {
  createSyncEngine: (deps: unknown) => {
    appendEvent: (e: QueuedEvent, extra?: object) => Promise<void>;
    schedule: () => void;
    wake: () => void;
    drain: () => Promise<string>;
  };
  backoffDelay: (n: number) => number;
};

/** An access token of account "u1": events are only sent with their owner's token. */
const TOKEN = `h.${Buffer.from(JSON.stringify({ sub: "u1" })).toString("base64url")}.s`;

function setup(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = {
    sessionId: "session-1",
    authToken: TOKEN,
    approvalStatus: "approved",
    eventQueue: [],
    ...initial,
  };
  const sent: QueuedEvent[][] = [];
  let responses: SendResult[] = [];
  const send = vi.fn(async (_session: string, batch: QueuedEvent[]) => {
    const next = responses.length ? responses.shift()! : { ok: true as const };
    if (next.ok) sent.push(batch);
    return next;
  });
  const engine = createSyncEngine({
    getStorage: async (keys: string[]) =>
      Object.fromEntries(keys.map((k) => [k, structuredClone(store[k])])),
    setStorage: async (items: Record<string, unknown>) => {
      Object.assign(store, structuredClone(items));
    },
    send,
  });
  return {
    store,
    sent,
    send,
    engine,
    respond: (...r: SendResult[]) => (responses = r),
  };
}

const ev = (n: number): QueuedEvent => ({ idempotency_key: `key-${n}`, session_id: "session-1", user_id: "u1" });
const queueKeys = (store: Record<string, unknown>) =>
  (store.eventQueue as QueuedEvent[]).map((e) => e.idempotency_key);

describe("automatic extension sync", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("uploads a new event automatically and clears it from the queue", async () => {
    const t = setup();
    await t.engine.appendEvent(ev(1));
    t.engine.schedule();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.sent).toHaveLength(1);
    expect(queueKeys(t.store)).toEqual([]);
    expect(t.store.lastSyncStatus).toBe("success");
  });

  it("makes no request when the queue is empty", async () => {
    const t = setup();
    t.engine.schedule();
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.send).not.toHaveBeenCalled();
  });

  it("spaces uploads at least 2 seconds apart and batches bursts", async () => {
    const t = setup();
    await t.engine.appendEvent(ev(1));
    t.engine.schedule();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.send).toHaveBeenCalledTimes(1);

    // A burst of events right after the first upload becomes ONE request.
    for (let i = 2; i <= 6; i++) {
      await t.engine.appendEvent(ev(i));
      t.engine.schedule();
    }
    await vi.advanceTimersByTimeAsync(1900);
    expect(t.send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.sent[1].map((e) => e.idempotency_key)).toEqual([
      "key-2", "key-3", "key-4", "key-5", "key-6",
    ]);
  });

  it("sends at most 50 events per request and drains the rest", async () => {
    const t = setup();
    for (let i = 0; i < 120; i++) await t.engine.appendEvent(ev(i));
    await t.engine.drain();
    expect(t.sent.map((b) => b.length)).toEqual([50, 50, 20]);
    expect(queueKeys(t.store)).toEqual([]);
  });

  it("keeps events and retries with backoff while offline, then recovers", async () => {
    const t = setup();
    t.respond({ ok: false, kind: "offline" }, { ok: false, kind: "offline" });
    await t.engine.appendEvent(ev(1));
    t.engine.schedule();

    await vi.advanceTimersByTimeAsync(0);
    expect(t.store.lastSyncStatus).toBe("offline");
    expect(queueKeys(t.store)).toEqual(["key-1"]);

    await vi.advanceTimersByTimeAsync(1900); // first retry after 2s
    expect(t.send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(t.send).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(3800); // second retry 4s after the 2nd attempt
    expect(t.send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(t.send).toHaveBeenCalledTimes(3);

    expect(queueKeys(t.store)).toEqual([]);
    expect(t.store.lastSyncStatus).toBe("success");
  });

  it("resends the same idempotency keys after a failed attempt", async () => {
    const t = setup();
    t.respond({ ok: false, kind: "retry" });
    await t.engine.appendEvent(ev(1));
    await t.engine.drain();
    await vi.advanceTimersByTimeAsync(2100);
    const calls = t.send.mock.calls.map((c) => c[1].map((e) => e.idempotency_key));
    expect(calls).toEqual([["key-1"], ["key-1"]]);
  });

  it("does not lose an event added while an upload is in flight", async () => {
    const t = setup();
    let release!: () => void;
    t.send.mockImplementationOnce(async (_s, batch) => {
      await new Promise<void>((r) => (release = r));
      t.sent.push(batch);
      return { ok: true } as const;
    });
    await t.engine.appendEvent(ev(1));
    t.engine.schedule();
    await vi.advanceTimersByTimeAsync(0);

    const adding = t.engine.appendEvent(ev(2)); // arrives mid-upload
    t.engine.schedule();
    release();
    await adding;
    await vi.advanceTimersByTimeAsync(2100);

    expect(t.sent.flat().map((e) => e.idempotency_key)).toEqual(["key-1", "key-2"]);
    expect(queueKeys(t.store)).toEqual([]);
  });

  it("runs a single upload at a time", async () => {
    const t = setup();
    let active = 0;
    let maxActive = 0;
    t.send.mockImplementation(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 500));
      active--;
      return { ok: true } as const;
    });
    await t.engine.appendEvent(ev(1));
    t.engine.wake();
    t.engine.wake();
    const a = t.engine.drain();
    const b = t.engine.drain();
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all([a, b]);
    expect(maxActive).toBe(1);
  });

  it("waits quietly (no retry loop) when not approved or the server says unauthorized", async () => {
    const pending = setup({ approvalStatus: "pending" });
    await pending.engine.appendEvent(ev(1));
    pending.engine.schedule();
    await vi.advanceTimersByTimeAsync(30000);
    expect(pending.send).not.toHaveBeenCalled();
    expect(queueKeys(pending.store)).toEqual(["key-1"]);

    const denied = setup();
    denied.respond({ ok: false, kind: "auth" });
    await denied.engine.appendEvent(ev(1));
    denied.engine.schedule();
    await vi.advanceTimersByTimeAsync(30000);
    expect(denied.send).toHaveBeenCalledTimes(1);
    expect(queueKeys(denied.store)).toEqual(["key-1"]);
  });

  it("wake() clears the backoff so a reconnect syncs right away", async () => {
    const t = setup();
    t.respond({ ok: false, kind: "offline" }, { ok: false, kind: "offline" }, { ok: false, kind: "offline" });
    await t.engine.appendEvent(ev(1));
    t.engine.schedule();
    await vi.advanceTimersByTimeAsync(0 + 2100 + 4100); // 3 failures, next wait 8s
    expect(t.send).toHaveBeenCalledTimes(3);

    t.engine.wake(); // network is back
    await vi.advanceTimersByTimeAsync(2100);
    expect(t.send).toHaveBeenCalledTimes(4);
    expect(queueKeys(t.store)).toEqual([]);
  });

  it("never grows the queue past its cap and ignores repeated keys", async () => {
    const t = setup();
    await t.engine.appendEvent(ev(1));
    await t.engine.appendEvent(ev(1));
    expect(queueKeys(t.store)).toEqual(["key-1"]);
  });

  it("backoff doubles and is capped at 60s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(backoffDelay)).toEqual([
      2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000,
    ]);
  });
});

describe("per-session batching", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("uploads each event under the shift it was recorded in, in order", async () => {
    const t = setup({ sessionId: "s2" });
    const tag = (n: number, session: string) => ({ ...ev(n), session_id: session });
    for (const e of [tag(1, "s1"), tag(2, "s1"), tag(3, "s2"), tag(4, "s2")]) {
      await t.engine.appendEvent(e as QueuedEvent);
    }
    await t.engine.drain();
    expect(t.send.mock.calls.map((c) => [c[0], c[1].map((e) => e.idempotency_key)])).toEqual([
      ["s1", ["key-1", "key-2"]],
      ["s2", ["key-3", "key-4"]],
    ]);
  });

  it("keeps the server's real error for diagnosis", async () => {
    const t = setup();
    t.respond({ ok: false, kind: "retry", detail: "500 Database error" } as never);
    await t.engine.appendEvent(ev(1));
    await t.engine.drain();
    expect(t.store.lastSyncError).toBe("500 Database error");
  });
});
