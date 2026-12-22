import { describe, expect, it } from "vitest";
import {
  deriveLiveStatus,
  fetchLatestTicks,
  freshnessMs,
  pickLatestTicks,
  type LiveInput,
  type TickRow,
} from "@/lib/live-status";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const ago = (s: number) => new Date(NOW - s * 1000).toISOString();
const FRESH = 150_000;
const input = (o: Partial<LiveInput>): LiveInput => ({
  sessionStatus: "active",
  sessionStartedAt: ago(3600),
  lastTickType: "active_tick",
  lastActivityAt: ago(10),
  ...o,
});

describe("deriveLiveStatus", () => {
  it("no open shift is Off Shift, whatever ticks exist", () => {
    expect(deriveLiveStatus(input({ sessionStatus: null }), NOW, FRESH)).toBe("off_shift");
  });
  it("a paused shift is On Break even with fresh ticks", () => {
    expect(deriveLiveStatus(input({ sessionStatus: "paused" }), NOW, FRESH)).toBe("on_break");
  });
  it("active shift with a fresh active tick is Working", () => {
    expect(deriveLiveStatus(input({}), NOW, FRESH)).toBe("working");
  });
  it("active shift with a fresh idle tick is Idle", () => {
    expect(deriveLiveStatus(input({ lastTickType: "idle_tick" }), NOW, FRESH)).toBe("idle");
  });
  it("an open shift with no tick is Offline, never Working", () => {
    expect(deriveLiveStatus(input({ lastTickType: null, lastActivityAt: null }), NOW, FRESH)).toBe("offline");
  });
  it("the freshness limit is exact", () => {
    expect(deriveLiveStatus(input({ lastActivityAt: ago(150) }), NOW, FRESH)).toBe("working");
    expect(deriveLiveStatus(input({ lastActivityAt: ago(151) }), NOW, FRESH)).toBe("offline");
  });
  it("a tick stamped in the future or unreadable is not trusted", () => {
    expect(deriveLiveStatus(input({ lastActivityAt: ago(-3600) }), NOW, FRESH)).toBe("offline");
    expect(deriveLiveStatus(input({ lastActivityAt: "garbage" }), NOW, FRESH)).toBe("offline");
  });
  it("a small clock difference is tolerated", () => {
    expect(deriveLiveStatus(input({ lastActivityAt: ago(-20) }), NOW, FRESH)).toBe("working");
  });
});

describe("freshnessMs", () => {
  it("defaults to 150 s and clamps to 60-600 s", () => {
    expect(freshnessMs(undefined)).toBe(150_000);
    expect(freshnessMs("")).toBe(150_000);
    expect(freshnessMs("abc")).toBe(150_000);
    expect(freshnessMs("10")).toBe(60_000);
    expect(freshnessMs("180")).toBe(180_000);
    expect(freshnessMs("99999")).toBe(600_000);
  });
});

const row = (user: string, ago_: number, type = "active_tick", app = "A"): TickRow => ({
  user_id: user, event_type: type, window_title: `${app} t`, app_name: app, recorded_at: ago(ago_),
});

describe("pickLatestTicks", () => {
  const shifts = new Map([["u1", ago(600)], ["u2", ago(600)]]);
  it("keeps the newest tick per member within the shift", () => {
    const got = pickLatestTicks([row("u1", 50, "active_tick", "Old"), row("u1", 5, "idle_tick", "New"), row("u2", 30)], shifts, NOW);
    expect(got.get("u1")).toMatchObject({ tickType: "idle_tick", appName: "New" });
    expect(got.get("u2")?.appName).toBe("A");
  });
  it("drops other event types, members off shift, earlier shifts and future ticks", () => {
    const got = pickLatestTicks(
      [row("u1", 5, "break_start"), row("u3", 5), row("u2", 700), row("u1", -3600)],
      shifts,
      NOW,
    );
    expect(got.size).toBe(0);
  });
});

describe("fetchLatestTicks", () => {
  const shifts = new Map([["u1", ago(600)]]);
  const builder = (rows: unknown[], error: unknown = null, log: string[] = []) => {
    const q: Record<string, unknown> = {};
    for (const m of ["eq", "in", "gte", "order", "limit"]) q[m] = (...a: unknown[]) => { log.push(`${m}:${a[0]}`); return q; };
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error }).then(ok);
    return { select: () => q };
  };

  it("makes no query when nobody is on shift", async () => {
    const out = await fetchLatestTicks({ from: () => { throw new Error("queried"); } } as never, "o", new Map(), NOW);
    expect(out).toEqual({ ticks: new Map(), failed: false });
  });
  it("uses the function when it exists and makes one call", async () => {
    let calls = 0;
    const out = await fetchLatestTicks(
      { rpc: async () => { calls++; return { data: [row("u1", 5)], error: null }; }, from: () => { throw new Error("no"); } } as never,
      "o", shifts, NOW,
    );
    expect(calls).toBe(1);
    expect(out.ticks.get("u1")?.tickType).toBe("active_tick");
  });
  it("falls back to one organization-scoped query when the function is missing", async () => {
    const log: string[] = [];
    const out = await fetchLatestTicks(
      { rpc: async () => ({ data: null, error: { code: "PGRST202" } }), from: () => builder([row("u1", 5)], null, log) } as never,
      "o", shifts, NOW,
    );
    expect(log).toContain("eq:organization_id");
    expect(out.ticks.get("u1")).toBeDefined();
  });
  it("reports a failed query instead of inventing activity", async () => {
    const out = await fetchLatestTicks({ from: () => builder([], { message: "boom" }) } as never, "o", shifts, NOW);
    expect(out.failed).toBe(true);
    expect(out.ticks.size).toBe(0);
  });
});
