import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseClientIp, withinRateLimits, rateKey, rateLimitMessage, ipCheck } from "@/lib/rate-limit";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const hdr = (h: Record<string, string>) => (n: string) => h[n.toLowerCase()] ?? null;
const checks = [{ key: "k", limit: 1, windowSeconds: 60 }];
const client = (impl: () => Promise<{ data: unknown; error: unknown }>) =>
  ({ rpc: vi.fn(impl) }) as never;

describe("parseClientIp", () => {
  it("ignores client-supplied left-hand entries (one trusted proxy)", () => {
    expect(parseClientIp(hdr({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }), {})).toBe("203.0.113.9");
    expect(parseClientIp(hdr({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.9" }), {})).toBe("203.0.113.9");
  });
  it("counts trusted hops from the right", () => {
    expect(parseClientIp(hdr({ "x-forwarded-for": "6.6.6.6, 203.0.113.9, 10.0.0.2" }), { TRUSTED_PROXY_HOPS: "2" })).toBe("203.0.113.9");
  });
  it("uses a named header only when configured, and never x-real-ip by default", () => {
    const h = hdr({ "cf-connecting-ip": "198.51.100.4", "x-real-ip": "9.9.9.9" });
    expect(parseClientIp(h, { TRUSTED_IP_HEADER: "CF-Connecting-IP" })).toBe("198.51.100.4");
    expect(parseClientIp(h, {})).toBe("unknown");
  });
  it("rejects values that are not addresses and falls back to one shared bucket", () => {
    expect(parseClientIp(hdr({ "x-forwarded-for": "<script>" }), {})).toBe("unknown");
    expect(parseClientIp(hdr({}), {})).toBe("unknown");
    expect(parseClientIp(hdr({ "x-forwarded-for": "2001:db8::1" }), {})).toBe("2001:db8::1");
  });
});

describe("withinRateLimits failure strategy", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

  it("allows within the limit and denies over it", async () => {
    expect(await withinRateLimits(client(async () => ({ data: { allowed: true }, error: null })), checks)).toMatchObject({ allowed: true, status: "ok" });
    const over = await withinRateLimits(client(async () => ({ data: { allowed: false, retry_after_seconds: 7 }, error: null })), checks);
    expect(over).toMatchObject({ allowed: false, status: "limited", retryAfterSeconds: 7 });
    expect(rateLimitMessage(over)).toMatch(/Too many/);
  });

  it("fails CLOSED when the counter errors", async () => {
    const r = await withinRateLimits(client(async () => ({ data: null, error: { code: "XX000" } })), checks);
    expect(r).toMatchObject({ allowed: false, status: "unavailable" });
    expect(rateLimitMessage(r)).toMatch(/temporarily unavailable/);
  });

  it("fails CLOSED when the counter throws or hangs", async () => {
    expect((await withinRateLimits(client(async () => { throw new Error("net"); }), checks)).allowed).toBe(false);
    vi.useFakeTimers();
    const p = withinRateLimits(client(() => new Promise(() => {})), checks);
    await vi.advanceTimersByTimeAsync(3100);
    expect(await p).toMatchObject({ allowed: false, status: "unavailable" });
    vi.useRealTimers();
  });

  it("counts every key at the same time", async () => {
    let waiting = 0;
    let release!: () => void;
    const all = new Promise<void>((r) => { release = r; });
    const r = await withinRateLimits(client(async () => {
      if (++waiting === 3) release();
      await all; // never answers unless all three were asked
      return { data: { allowed: true }, error: null };
    }), [...checks, ...checks, ...checks]);
    expect(r).toMatchObject({ allowed: true, status: "ok" });
  });

  it("denies when any one of several keys errors", async () => {
    let n = 0;
    const r = await withinRateLimits(client(async () => (++n === 1 ? { data: { allowed: true }, error: null } : { data: null, error: { code: "XX000" } })), [...checks, ...checks]);
    expect(r.allowed).toBe(false);
  });

  it("allows during the rollout window before migration 00024, and says so", async () => {
    const r = await withinRateLimits(client(async () => ({ data: null, error: { code: "PGRST202" } })), checks);
    expect(r).toMatchObject({ allowed: true, status: "not_migrated" });
  });

  it("without the service role: denied, unless the caller opts in", async () => {
    expect(await withinRateLimits(null, checks)).toMatchObject({ allowed: false, status: "no_service_role" });
    expect((await withinRateLimits(null, checks, { allowWithoutServiceRole: true })).allowed).toBe(true);
  });

  it("keys hide the identifier", () => {
    expect(rateKey("login:id", " Me@X.io ")).toBe(rateKey("login:id", "me@x.io"));
    expect(rateKey("login:id", "me@x.io")).not.toContain("me@x.io");
  });
});

describe("ipCheck", () => {
  it("gives the shared unknown-address bucket a wider limit so a proxy mistake cannot lock everyone out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = await ipCheck("login", { limit: 30, windowSeconds: 900 });
    expect(c.limit).toBe(300);
    expect(c.key.startsWith("login:ip:")).toBe(true);
  });
});
