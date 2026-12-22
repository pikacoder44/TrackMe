import { createRequire } from "module";
import { beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createAuthManager, tokenExpiryMs, REFRESH_AHEAD_MS } = require("../../extension/sync-engine.js") as {
  createAuthManager: (deps: unknown) => {
    refresh: () => Promise<{ ok: boolean; kind?: string; superseded?: boolean }>;
    ensureFresh: () => Promise<{ ok: boolean; refreshed?: boolean }>;
    authedFetch: (path: string, options?: object, serverUrl?: string) => Promise<Response>;
    verifyAccount: () => Promise<{ status: string | null; canTrack?: boolean }>;
  };
  tokenExpiryMs: (expiresAt: unknown, accessToken: unknown) => number | null;
  REFRESH_AHEAD_MS: number;
};

const T0 = 1_800_000_000_000; // a fixed "now", in ms
const SERVER = "https://trackme.test";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const jwt = (exp: number) =>
  `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;

type Mode = "ok" | "unavailable" | "offline" | "garbage";

/** A tiny TrackMe server: it knows one valid access token and one valid refresh token. */
function setup(initial: Record<string, unknown> = {}, opts: { status?: string; refreshDelayMs?: number } = {}) {
  const store: Record<string, unknown> = {
    authToken: "at0",
    refreshToken: "rt0",
    tokenExpiresAt: (T0 + 3_600_000) / 1000,
    eventQueue: [{ idempotency_key: "k1" }, { idempotency_key: "k2" }],
    ...initial,
  };
  const server = {
    access: "at0",
    refresh: "rt0",
    n: 0,
    refreshCalls: [] as string[],
    statusCalls: 0,
    refreshMode: "ok" as Mode,
    network: true,
    clock: T0,
    alwaysUnauth: false,
    onRefused: null as null | (() => void),
  };
  const fetch = async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
    await new Promise((r) => setTimeout(r, Math.random() * 4));
    if (!server.network) throw new TypeError("Failed to fetch");
    const path = url.replace(SERVER, "");
    if (path === "/api/v1/extension/refresh") {
      server.refreshCalls.push(JSON.parse(init.body!).refreshToken);
      if (opts.refreshDelayMs) await new Promise((r) => setTimeout(r, opts.refreshDelayMs));
      if (server.refreshMode === "unavailable") return json({ error: "x", code: "temporary" }, 503);
      if (server.refreshMode === "garbage") return new Response("<html>", { status: 200 });
      if (JSON.parse(init.body!).refreshToken !== server.refresh) return json({ error: "Sign in again." }, 401);
      server.n++;
      server.access = `at${server.n}`;
      server.refresh = `rt${server.n}`;
      return json({
        accessToken: server.access,
        refreshToken: server.refresh,
        expiresAt: (server.clock + 3_600_000) / 1000,
      });
    }
    const bearer = init.headers?.Authorization;
    const good = bearer === `Bearer ${server.access}`;
    if (path === "/api/v1/auth/status") {
      server.statusCalls++;
      // Like the real route: an expired or unknown token is HTTP 200 authenticated:false.
      return good && !server.alwaysUnauth
        ? json({
            authenticated: true,
            status: opts.status ?? "approved",
            canTrack: (opts.status ?? "approved") === "approved",
            userId: "u1",
            email: "a@b.c",
            fullName: "A B",
            username: "ab",
            role: "member",
            organizationId: "o1",
            organizationName: "Team",
          })
        : json({ authenticated: false, status: "unauthenticated", canTrack: false });
    }
    if (!good) server.onRefused?.();
    return good ? json({ ok: true }) : json({ error: "Unauthorized" }, 401);
  };
  const manager = () =>
    createAuthManager({
      getStorage: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, structuredClone(store[k])])),
      setStorage: async (items: Record<string, unknown>) => void Object.assign(store, structuredClone(items)),
      fetch,
      defaultServerUrl: SERVER,
      now: () => server.clock,
    });
  return { store, server, auth: manager(), manager };
}

const server_alwaysUnauth = (t: ReturnType<typeof setup>) => {
  t.server.alwaysUnauth = true;
};
const expire = (t: ReturnType<typeof setup>) => {
  t.server.access = "at-server-side-rotated"; // the stored at0 no longer works
};
const queueIntact = (store: Record<string, unknown>) =>
  expect((store.eventQueue as { idempotency_key: string }[]).map((e) => e.idempotency_key)).toEqual(["k1", "k2"]);

describe("extension sign-in: refresh and recovery", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it("an expired access token with a valid refresh token is refreshed and the connection stays", async () => {
    expire(t);
    const result = await t.auth.verifyAccount();
    expect(result).toEqual({ status: "approved", canTrack: true });
    expect(t.server.refreshCalls).toEqual(["rt0"]);
    expect(t.store).toMatchObject({ authToken: "at1", refreshToken: "rt1", approvalStatus: "approved", organizationId: "o1" });
    expect(t.store.tokenExpiresAt).toBe((T0 + 3_600_000) / 1000);
    expect((t.store.userProfile as { email: string }).email).toBe("a@b.c");
    queueIntact(t.store);
  });

  it("authenticated:false (HTTP 200) with a valid refresh token tries a refresh first and never clears first", async () => {
    expire(t);
    await t.auth.verifyAccount();
    expect(t.server.refreshCalls.length).toBeGreaterThanOrEqual(1);
    expect(t.store.refreshToken).not.toBe("");
  });

  it("a dead refresh token clears the credentials and asks to pair again, keeping queued events", async () => {
    expire(t);
    t.server.refresh = "something-else"; // revoked
    const result = await t.auth.verifyAccount();
    expect(result).toEqual({ status: "unauthenticated" });
    expect(t.store).toMatchObject({ authToken: "", refreshToken: "", approvalStatus: "unknown" });
    queueIntact(t.store);
  });

  it("an unavailable refresh endpoint (503) keeps the credentials", async () => {
    expire(t);
    t.server.refreshMode = "unavailable";
    expect(await t.auth.verifyAccount()).toEqual({ status: null });
    expect(t.store).toMatchObject({ authToken: "at0", refreshToken: "rt0" });
    queueIntact(t.store);
  });

  it("an unreadable refresh answer keeps the credentials", async () => {
    expire(t);
    t.server.refreshMode = "garbage";
    expect(await t.auth.verifyAccount()).toEqual({ status: null });
    expect(t.store).toMatchObject({ authToken: "at0", refreshToken: "rt0" });
  });

  it("no network keeps the credentials, for verification and for ordinary requests", async () => {
    expire(t);
    t.server.network = false;
    expect(await t.auth.verifyAccount()).toEqual({ status: null });
    await expect(t.auth.authedFetch("/api/v1/events/sync")).rejects.toThrow();
    expect(t.store).toMatchObject({ authToken: "at0", refreshToken: "rt0" });
    queueIntact(t.store);
    // and it recovers by itself when the network is back
    t.server.network = true;
    expect(await t.auth.verifyAccount()).toMatchObject({ status: "approved" });
    expect(t.store.authToken).toBe("at1");
  });

  it("an expired token with a refresh token that dies during a request throws nothing and clears only tokens", async () => {
    expire(t);
    t.server.refresh = "other";
    const res = await t.auth.authedFetch("/api/v1/events/sync");
    expect(res.status).toBe(401);
    expect(t.store).toMatchObject({ authToken: "", refreshToken: "" });
    queueIntact(t.store);
  });

  it("no refresh token and a refused access token: connection is over", async () => {
    t = setup({ refreshToken: "" });
    expire(t);
    expect(await t.auth.verifyAccount()).toEqual({ status: "unauthenticated" });
    expect(t.server.refreshCalls).toEqual([]);
    expect(t.store.authToken).toBe("");
  });

  it("nothing stored means unauthenticated without any request", async () => {
    t = setup({ authToken: "", refreshToken: "" });
    expect(await t.auth.verifyAccount()).toEqual({ status: "unauthenticated" });
    expect(t.server.statusCalls + t.server.refreshCalls.length).toBe(0);
  });

  it("a freshly refreshed token that the status route still refuses is not treated as a lost connection", async () => {
    server_alwaysUnauth(t);
    expect(await t.auth.verifyAccount()).toEqual({ status: null });
    expect(t.server.refreshCalls).toEqual(["rt0"]); // it did try to refresh
    expect(t.store).toMatchObject({ authToken: "at1", refreshToken: "rt1" }); // and kept the new tokens
    queueIntact(t.store);
  });

  it("an unapproved account is stored as pending and cannot track", async () => {
    t = setup({}, { status: "pending" });
    expect(await t.auth.verifyAccount()).toEqual({ status: "pending", canTrack: false });
    expect(t.store).toMatchObject({ approvalStatus: "pending", organizationId: null });
  });
});

describe("single-flight refresh and rotation", () => {
  it("ten simultaneous callers share exactly one refresh request and all succeed", async () => {
    const t = setup({}, { refreshDelayMs: 15 });
    expire(t);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => t.auth.authedFetch("/api/v1/events/sync")),
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(t.server.refreshCalls).toEqual(["rt0"]);
    expect(t.store).toMatchObject({ authToken: "at1", refreshToken: "rt1" });
  });

  it("ten direct refresh() calls share one request and one result", async () => {
    const t = setup({}, { refreshDelayMs: 15 });
    const results = await Promise.all(Array.from({ length: 10 }, () => t.auth.refresh()));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(t.server.refreshCalls).toEqual(["rt0"]);
  });

  it("verification calls from several places at once still use one refresh", async () => {
    const t = setup({}, { refreshDelayMs: 15 });
    expire(t);
    const answers = await Promise.all(Array.from({ length: 6 }, () => t.auth.verifyAccount()));
    expect(answers.every((a) => a.status === "approved")).toBe(true);
    expect(t.server.refreshCalls).toEqual(["rt0"]);
  });

  it("the rotated refresh token is saved and used next time; the old one is never sent again", async () => {
    const t = setup();
    await t.auth.refresh();
    expect(t.store.refreshToken).toBe("rt1");
    await t.auth.refresh();
    expect(t.server.refreshCalls).toEqual(["rt0", "rt1"]);
    expect(t.store).toMatchObject({ authToken: "at2", refreshToken: "rt2" });
  });

  it("a refresh that finishes after a re-pair does not overwrite the new connection", async () => {
    const t = setup({}, { refreshDelayMs: 20 });
    const pending = t.auth.refresh();
    await new Promise((r) => setTimeout(r, 5));
    Object.assign(t.store, { authToken: "paired-at", refreshToken: "paired-rt" }); // user pairs again meanwhile
    expect(await pending).toMatchObject({ ok: true, superseded: true });
    expect(t.store).toMatchObject({ authToken: "paired-at", refreshToken: "paired-rt" });
  });

  it("a refusal that arrives after a re-pair does not clear the new connection", async () => {
    const t = setup({}, { refreshDelayMs: 20 });
    t.server.refresh = "nope"; // the old token will be refused
    const pending = t.auth.refresh();
    await new Promise((r) => setTimeout(r, 5));
    Object.assign(t.store, { authToken: "paired-at", refreshToken: "paired-rt" });
    expect(await pending).toMatchObject({ ok: true });
    expect(t.store).toMatchObject({ authToken: "paired-at", refreshToken: "paired-rt" });
  });

  it("a request refused with an old token, when a newer one is already stored, retries without rotating again", async () => {
    const t = setup();
    // The server only accepts at1. This caller sends at0; while the server
    // refuses it, another caller finishes a refresh and stores at1.
    t.server.access = "at1";
    t.server.refresh = "rt1";
    t.server.n = 1;
    t.server.onRefused = () => {
      t.server.onRefused = null;
      Object.assign(t.store, { authToken: "at1", refreshToken: "rt1" });
    };
    const res = await t.auth.authedFetch("/api/v1/events/sync");
    expect(res.status).toBe(200);
    expect(t.server.refreshCalls).toEqual([]);
  });
});

describe("proactive refresh", () => {
  it("refreshes before a request fails when the token expires within five minutes", async () => {
    const t = setup({ tokenExpiresAt: (T0 + 4 * 60_000) / 1000 });
    const res = await t.auth.authedFetch("/api/v1/events/sync");
    expect(res.status).toBe(200);
    expect(t.server.refreshCalls).toEqual(["rt0"]); // no 401 happened first
    expect(t.store).toMatchObject({ authToken: "at1", refreshToken: "rt1" });
    expect(t.store.tokenExpiresAt).toBe((T0 + 3_600_000) / 1000);
  });

  it("does not refresh when the token has more than five minutes left", async () => {
    const t = setup({ tokenExpiresAt: (T0 + REFRESH_AHEAD_MS + 60_000) / 1000 });
    await t.auth.authedFetch("/api/v1/events/sync");
    expect(t.server.refreshCalls).toEqual([]);
  });

  it("ensureFresh on its own (the alarm tick) refreshes an already expired token", async () => {
    const t = setup({ tokenExpiresAt: (T0 - 60_000) / 1000 });
    expect(await t.auth.ensureFresh()).toMatchObject({ ok: true });
    expect(t.store.authToken).toBe("at1");
  });

  it("failed proactive refresh keeps the old token and the request still goes out", async () => {
    const t = setup({ tokenExpiresAt: (T0 + 60_000) / 1000 });
    t.server.refreshMode = "unavailable";
    const res = await t.auth.authedFetch("/api/v1/events/sync");
    expect(res.status).toBe(200); // the old token still works for now
    expect(t.store).toMatchObject({ authToken: "at0", refreshToken: "rt0" });
  });

  it("reads expiry safely: seconds, milliseconds, the token's own exp, and junk", () => {
    expect(tokenExpiryMs(1_800_000_000, "x")).toBe(1_800_000_000_000);
    expect(tokenExpiryMs(1_800_000_000_000, "x")).toBe(1_800_000_000_000);
    expect(tokenExpiryMs(undefined, jwt(1_800_000_000))).toBe(1_800_000_000_000);
    expect(tokenExpiryMs("garbage", jwt(1_800_000_000))).toBe(1_800_000_000_000);
    for (const bad of [undefined, null, "", "abc", NaN, -5, 0, {}]) {
      expect(tokenExpiryMs(bad, "not-a-jwt")).toBeNull();
    }
    expect(tokenExpiryMs(null, "a.%%%.c")).toBeNull();
  });

  it("a missing expiry falls back to the token's exp claim for the proactive check", async () => {
    const t = setup({ tokenExpiresAt: null, authToken: jwt((T0 + 2 * 60_000) / 1000) });
    t.server.access = t.store.authToken as string;
    await t.auth.authedFetch("/api/v1/events/sync");
    expect(t.server.refreshCalls).toEqual(["rt0"]);
  });

  it("a malformed expiry with an opaque token does not crash and does not refresh", async () => {
    const t = setup({ tokenExpiresAt: "soon" });
    const res = await t.auth.authedFetch("/api/v1/events/sync");
    expect(res.status).toBe(200);
    expect(t.server.refreshCalls).toEqual([]);
  });
});

describe("restart", () => {
  it("a fresh worker over the same storage keeps the connection without pairing again", async () => {
    const t = setup();
    expire(t);
    await t.auth.verifyAccount(); // worker 1 refreshes
    const worker2 = t.manager(); // browser restarted: new in-memory state, same storage
    expect(await worker2.verifyAccount()).toMatchObject({ status: "approved" });
    expect(t.server.refreshCalls).toEqual(["rt0"]); // nothing extra was needed
    expect(t.store.refreshToken).toBe("rt1");
  });

  it("a worker that wakes up after the access token expired recovers on its first check", async () => {
    const t = setup({ tokenExpiresAt: (T0 - 3_600_000) / 1000 });
    expire(t);
    expect(await t.manager().verifyAccount()).toMatchObject({ status: "approved" });
    expect(t.store.authToken).toBe("at1");
  });
});
