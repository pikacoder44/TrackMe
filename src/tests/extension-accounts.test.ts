import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// Two people, one browser: the real background.js and sync-engine.js against a small
// TrackMe server that files activity under whoever the bearer token belongs to.
const root = path.resolve(__dirname, "../../extension");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

type Tick = { idempotency_key: string; session_id: string; user_id?: string; timestamp: string; window_title: string };
type Shift = { sessionId: string; organizationId: string; startedAt: string; status: string };
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
let serial = 0;
const tokenOf = (user: string) =>
  `h.${Buffer.from(JSON.stringify({ sub: user, exp: 4_000_000_000, n: ++serial })).toString("base64url")}.s`;
const userOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub as string;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const HOUR = 3_600_000;

function browser(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  const server = {
    online: true,
    shifts: { [A]: null, [B]: null } as Record<string, Shift | null>,
    revision: { [A]: 50, [B]: 2 } as Record<string, number>,
    stored: [] as { user: string; title: string; session: string }[],
    refresh: {} as Record<string, string>,
    /** Runs while a request is on its way, before the answer. */
    during: null as null | ((path: string) => void | Promise<void>),
    refuse: null as null | ((path: string, token: string) => boolean),
  };
  const page = { title: "A page" };
  let tabRead: null | (() => void) = null;
  const fetch = async (url: string, init: RequestInit = {}) => {
    const route = new URL(url).pathname;
    const token = String((init.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer ", "");
    const during = server.during;
    server.during = null;
    await during?.(route);
    if (!server.online) throw new TypeError("Failed to fetch");
    if (route.endsWith("/extension/refresh")) {
      const user = server.refresh[JSON.parse(String(init.body)).refreshToken];
      return user ? reply({ accessToken: tokenOf(user), refreshToken: `rt-${user}`, expiresAt: 4_000_000_000 }) : reply({}, 401);
    }
    if (!token || server.refuse?.(route, token)) return reply({ error: "Unauthorized" }, 401);
    const user = userOf(token);
    if (route.endsWith("/auth/status"))
      return reply({ authenticated: true, status: "approved", canTrack: true, userId: user, email: `${user}@x.io`, organizationId: "o1" });
    if (route.endsWith("/sessions/current"))
      return reply({ session: server.shifts[user], attendance: { revision: server.revision[user], asOf: new Date().toISOString(), session: null } });
    const body = JSON.parse(String(init.body)) as { session_id: string; events: Tick[] };
    server.stored.push(...body.events.map((e) => ({ user, title: e.window_title, session: body.session_id })));
    return reply({ status: "success" });
  };

  const noop: unknown = new Proxy(function () {}, { get: () => noop, apply: () => undefined });
  const chrome = new Proxy(
    {
      storage: {
        local: {
          get: (keys: string[], cb: (v: unknown) => void) => cb(Object.fromEntries(keys.map((k) => [k, structuredClone(store[k])]))),
          set: (items: Record<string, unknown>, cb?: () => void) => (Object.assign(store, structuredClone(items)), cb?.()),
        },
        onChanged: noop,
      },
      tabs: { query: (_q: unknown, cb: (t: unknown[]) => void) => (tabRead?.(), (tabRead = null), cb([{ url: "https://example.com/", title: page.title }])), onActivated: noop, onUpdated: noop },
      idle: { queryState: (_s: number, cb: (v: string) => void) => cb("active"), onStateChanged: noop, setDetectionInterval: noop },
      runtime: { onInstalled: noop, onStartup: noop, onMessage: noop },
      alarms: { get: noop, create: noop, onAlarm: noop },
    },
    { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : noop) },
  );
  /** A fresh worker over the same storage, as after a browser restart. */
  const start = () => {
    const context: Record<string, unknown> = {
      chrome, fetch, URL, crypto, Date, JSON, Math, Promise, queueMicrotask, TextEncoder, atob, Response,
      console: { ...console, warn: () => {} }, setTimeout: () => 0, clearTimeout: () => {},
    };
    context.self = context;
    context.importScripts = (f: string) => vm.runInContext(read(f), context);
    vm.createContext(context);
    vm.runInContext(read("background.js"), context);
    const run = (code: string) => vm.runInContext(code, context) as Promise<unknown>;
    return {
      capture: async (title: string) => { page.title = title; await run("captureTick('test')"); },
      verify: () => run("verifyAccount()"),
      reconcile: () => run("reconcileSessionNow({ capture: false })"),
      sync: () => run("flushAllEvents()"),
    };
  };
  const clockIn = (user: string) => {
    const shift = { sessionId: `shift-${user[0]}-${++serial}`, organizationId: "o1", startedAt: new Date().toISOString(), status: "active" };
    server.shifts[user] = shift;
    server.revision[user]++;
    return shift;
  };
  /** What both ways of connecting store. */
  const connect = (user: string) => {
    server.refresh[`rt-${user}`] = user;
    Object.assign(store, { authToken: tokenOf(user), refreshToken: `rt-${user}`, tokenExpiresAt: 4_000_000_000 });
  };
  /** What signing out in the popup stores: the popup's own function. */
  const signOut = async () => {
    const body = /async function clearConnection\(\) \{[\s\S]*?\n\}/.exec(read("popup.js"))![0];
    const engine = await import("../../extension/sync-engine.js" as string).catch(() => null);
    const node = { textContent: "" };
    const names = ["chrome", "self", "vault", "activityApp", "activityTitle"];
    const decl = "let authToken, refreshToken, employeeProfile, isAuthenticated, approvalStatus, currentStatus, sessionId, sessionStartedAt;";
    await new Function(...names, `${decl}${body}; return clearConnection();`)(chrome, { TrackMeSync: engine?.default ?? engine }, chrome.storage.local, node, { ...node });
  };
  const titles = (user: string) => server.stored.filter((s) => s.user === user).map((s) => s.title);
  const queued = () => ((store.eventQueue as Tick[]) ?? []).map((e) => e.window_title);
  const onTabRead = (fn: () => void) => void (tabRead = fn);
  return { store, server, start, onTabRead, connect, signOut, clockIn, titles, queued };
}

/** A works offline, so two of A's titles wait in the browser. */
async function withUnsentActivityOfA() {
  const t = browser();
  const shift = t.clockIn(A);
  const worker = t.start();
  t.connect(A);
  await worker.verify();
  await worker.reconcile();
  t.server.online = false;
  await worker.capture("A secret 1");
  await worker.capture("A secret 2");
  await worker.sync();
  expect(t.queued()).toEqual(["A secret 1", "A secret 2"]);
  return { ...t, worker, shift };
}

describe("two people sharing one browser", () => {
  it("A's unsent activity is never uploaded as B's, and still reaches A later", async () => {
    const t = await withUnsentActivityOfA();
    await t.signOut();
    t.server.online = true;
    const shiftB = t.clockIn(B);
    t.connect(B);
    await t.worker.verify();
    await t.worker.reconcile();
    await t.worker.capture("B work");
    await t.worker.sync();
    expect(t.titles(B)).toEqual(["B work"]);
    expect(t.server.stored.find((s) => s.user === B)!.session).toBe(shiftB.sessionId);
    expect(t.queued()).toEqual(["A secret 1", "A secret 2"]); // waiting for A, not lost

    await t.signOut();
    t.connect(A);
    await t.worker.verify();
    await t.worker.sync();
    expect(t.titles(A)).toEqual(["A secret 1", "A secret 2"]);
    expect(t.server.stored.filter((s) => s.user === A).every((s) => s.session === t.shift.sessionId)).toBe(true);
    expect(t.queued()).toEqual([]);
    expect(t.titles(B)).toEqual(["B work"]);
  });

  it.each(["sign out", "refused refresh token"])("after %s nothing is sent, and B never sees or sends A's", async (how) => {
    const t = await withUnsentActivityOfA();
    t.server.online = true;
    if (how === "sign out") await t.signOut();
    else {
      t.server.refresh = {}; // the connection was ended on the server
      t.server.refuse = () => true;
      await t.worker.verify();
      t.server.refuse = null;
    }
    expect(t.store).toMatchObject({ authToken: "", userProfile: null });
    await t.worker.sync();
    expect(t.server.stored).toEqual([]);

    t.connect(B); // no shift yet
    await t.worker.verify();
    expect(t.store).toMatchObject({ sessionId: null, sessionStatus: "offline", lastActiveTab: null });
    await t.worker.reconcile();
    await t.worker.capture("B, not clocked in");
    await t.worker.sync();
    expect(t.server.stored).toEqual([]);
    expect(t.queued()).toEqual(["A secret 1", "A secret 2"]);
  });

  it("B is followed even when A's attendance revision was higher", async () => {
    const t = await withUnsentActivityOfA();
    await t.worker.reconcile();
    t.server.online = true;
    const shift = t.clockIn(B);
    t.connect(B); // no sign-out in between: only the token changed
    await t.worker.reconcile();
    expect(t.store).toMatchObject({ shiftUserId: B, sessionId: shift.sessionId, attendanceRevision: 3 });
  });

  it("the same person reconnecting, a renewed token and a restarted worker keep the activity", async () => {
    const t = await withUnsentActivityOfA();
    await t.signOut();
    t.server.online = true;
    t.connect(A);
    t.store.tokenExpiresAt = 1; // must be renewed before the first request
    const before = t.store.authToken;
    const worker = t.start();
    await worker.verify();
    await worker.reconcile();
    await worker.sync();
    expect(t.store.authToken).not.toBe(before);
    expect(t.titles(A)).toEqual(["A secret 1", "A secret 2"]);
    expect(t.queued()).toEqual([]);
  });

  it("a switch while an upload is refused with 401 does not resend A's batch as B", async () => {
    const t = await withUnsentActivityOfA();
    t.server.online = true;
    const tokenA = t.store.authToken;
    t.server.refuse = (_path, token) => token === tokenA;
    t.server.during = () => t.connect(B); // B connects while A's request is on its way
    await t.worker.sync();
    expect(t.server.stored).toEqual([]);
    expect(t.queued()).toEqual(["A secret 1", "A secret 2"]);
  });

  it("a switch while A's token is being renewed keeps B connected and sends nothing", async () => {
    const t = await withUnsentActivityOfA();
    t.server.online = true;
    t.store.tokenExpiresAt = 1;
    t.server.during = (path) => {
      expect(path).toContain("/refresh");
      t.connect(B);
    };
    await t.worker.sync();
    expect(userOf(t.store.authToken as string)).toBe(B);
    expect(t.store.refreshToken).toBe(`rt-${B}`);
    expect(t.server.stored).toEqual([]);
  });

  it.each(["verify", "reconcile"] as const)("an answer about A that arrives after B connected is dropped (%s)", async (step) => {
    const t = await withUnsentActivityOfA();
    t.server.online = true;
    await t.signOut();
    t.connect(A);
    t.store.approvalStatus = "approved";
    t.server.during = async () => {
      await t.signOut();
      t.connect(B);
    };
    await t.worker[step]();
    expect(t.store).toMatchObject({ userProfile: null, sessionId: null });
    await t.worker.capture("B page");
    expect(t.queued()).toEqual(["A secret 1", "A secret 2"]);
  });

  it("records nothing when the account changes while the tab is read", async () => {
    const t = await withUnsentActivityOfA();
    t.onTabRead(() => t.connect(B));
    await t.worker.capture("whose page?");
    expect(t.queued()).toEqual(["A secret 1", "A secret 2"]);
    expect((t.store.lastActiveTab as { title: string }).title).toBe("A secret 2");
  });

  it("forgets unsent activity after a day, signed in or not", async () => {
    const t = await withUnsentActivityOfA();
    await t.signOut();
    const queue = t.store.eventQueue as Tick[];
    queue[0].timestamp = new Date(Date.now() - 25 * HOUR).toISOString();
    queue[1].timestamp = new Date(Date.now() - 23 * HOUR).toISOString();
    await t.worker.sync();
    expect(t.queued()).toEqual(["A secret 2"]);
  });

  it("events of an older build have no owner: only those of the confirmed own shift are kept", async () => {
    const old = (title: string, session?: string) => ({
      idempotency_key: `old-${title}`, session_id: session, window_title: title, timestamp: new Date().toISOString(),
    });
    const t = browser();
    const mine = t.clockIn(B);
    t.store.eventQueue = [old("A old", "shift-of-a"), old("B old", mine.sessionId), old("no shift")];
    t.connect(B);
    const worker = t.start();
    await worker.verify();
    await worker.sync();
    expect(t.server.stored).toEqual([]); // not before the server said whose shift it is
    await worker.reconcile();
    await worker.sync();
    expect(t.titles(B)).toEqual(["B old"]);
    expect(t.queued()).toEqual([]);
  });
});
