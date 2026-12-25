import { createHash, webcrypto } from "node:crypto";
import { createRequire } from "module";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WEB_GRANT, challengeFromVerifier, hashAuthCode, trustedExtensionOrigin } from "@/lib/extension-oauth";
import { syncExtension, type ExtensionReply } from "@/lib/extension-link";

const require = createRequire(import.meta.url);
const { createWebLink, isServerPage, forgetDevice } = require("../../extension/sync-engine.js") as {
  createWebLink: (deps: unknown) => { handle: (m: unknown) => Promise<ExtensionReply> };
  isServerPage: (sender: unknown, id: string, server: string) => boolean;
  forgetDevice: (storage: unknown, userId: string) => Promise<string | null>;
};

const SERVER = "https://trackme.test";
const token = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;
const web = (userId: string | null, extra: object = {}) => ({
  type: "session",
  web: { userId, eligible: true, ...extra },
});

const KEY = "k".repeat(43);
const known = { deviceKeys: { a: KEY } };

function setup(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  const t = { now: 1_000_000, status: "approved" as string | null, user: "a", offline: false, forgotten: false, looked: 0 };
  const revoked: string[] = [];
  const sent: string[] = [];
  const storage = {
    getStorage: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, store[k]])),
    setStorage: async (items: Record<string, unknown>) => void Object.assign(store, items),
  };
  const link = createWebLink({
    ...storage,
    crypto: webcrypto,
    now: () => t.now,
    defaultServerUrl: SERVER,
    verifyAccount: async () => ({ status: store.authToken ? t.status : "unauthenticated" }),
    onConnected: async () => void t.looked++,
    fetch: async (url: string, init: { body: string; headers: { Authorization: string } }) => {
      if (t.offline) throw new TypeError("offline");
      if (url.endsWith("/revoke")) {
        revoked.push(init.headers.Authorization);
        return new Response(null, { status: 204 });
      }
      expect(url).toBe(`${SERVER}/api/v1/extension/authorize/token`);
      const body = JSON.parse(init.body);
      expect(body.grant).toBe("web");
      sent.push(body.deviceKey);
      if (t.forgotten) return new Response(JSON.stringify({ code: "device_unknown" }), { status: 403 });
      return new Response(JSON.stringify({ accessToken: token(t.user), refreshToken: "r", expiresAt: 9 }), { status: 200 });
    },
  });
  return { link, store, t, revoked, sent, storage };
}

describe("extension side of the automatic connection", () => {
  it("a new or reinstalled browser waits for the click, however long ago the account agreed", async () => {
    const { link, store, t, sent } = setup();
    const first = await link.handle(web("a"));
    expect(first).toMatchObject({ state: "consent_required", challenge: expect.any(String) });
    expect(await link.handle(web("a"))).toEqual(first);
    const verifier = (store.webGrant as { verifier: string }).verifier;
    expect(first.challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    // The click: the page brings a code back.
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "connected" });
    expect(sent[0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(store).toMatchObject({ refreshToken: "r", webLinkedUser: "a", webGrant: null, deviceKeys: { a: sent[0] } });
    expect(t.looked).toBe(1);
  });

  it("a registered browser connects by itself, asking once for many tabs", async () => {
    const { link, sent } = setup({ ...known });
    expect((await link.handle(web("a"))).state).toBe("connecting");
    expect(await link.handle(web("a"))).toEqual({ state: "connecting" });
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "connected" });
    expect(sent).toEqual([KEY]);
  });

  it("forgets its key when the server no longer knows the browser", async () => {
    const { link, store, t } = setup({ ...known });
    await link.handle(web("a"));
    t.forgotten = true;
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "consent_required" });
    expect(store.deviceKeys).toEqual({});
    expect(store.authToken).toBeUndefined();
  });

  it("Disconnect destroys only this person's key, offline too", async () => {
    const { link, store, storage } = setup({ deviceKeys: { a: KEY, b: "other" } });
    expect(await forgetDevice(storage, "a")).toBe(KEY);
    expect(store.deviceKeys).toEqual({ b: "other" });
    await link.handle(web(null));
    await link.handle(web("b"));
    await link.handle({ type: "retry" });
    expect((await link.handle(web("a"))).state).toBe("consent_required");
  });

  it("a Disconnect pressed during the exchange wins", async () => {
    const { link, store, storage, revoked } = setup({ ...known });
    await link.handle(web("a"));
    const exchange = link.handle({ type: "grant", code: "c" });
    await Promise.resolve();
    await forgetDevice(storage, "a");
    expect(await exchange).toEqual({ state: "consent_required" });
    expect(store.authToken).toBeUndefined();
    expect(revoked).toHaveLength(1);
  });

  it("backs off after failures instead of looping", async () => {
    const { link, t } = setup({ ...known });
    await link.handle(web("a"));
    t.offline = true;
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "reconnecting" });
    t.now += 29_000;
    expect(await link.handle(web("a"))).toEqual({ state: "auth_required" });
    t.now += 2_000;
    expect((await link.handle(web("a"))).challenge).toBeTruthy();
    // The person can skip the wait.
    await link.handle({ type: "retry" });
    expect((await link.handle(web("a"))).challenge).toBeTruthy();
  });

  it("waits longer each time the website cannot get a code", async () => {
    const { link, t } = setup({ ...known });
    await link.handle(web("a"));
    await link.handle({ type: "grant_failed" });
    t.now += 29_000;
    expect(await link.handle(web("a"))).toEqual({ state: "auth_required" });
    t.now += 2_000;
    await link.handle(web("a"));
    await link.handle({ type: "grant_failed" });
    t.now += 59_000;
    expect(await link.handle(web("a"))).toEqual({ state: "auth_required" });
  });

  it("refuses a session for another account", async () => {
    const { link, store, t, revoked } = setup();
    await link.handle(web("a"));
    t.user = "intruder";
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "auth_required" });
    expect(store.authToken).toBeUndefined();
    expect(revoked).toHaveLength(1);
  });

  it("drops the old account at once when someone else is signed in", async () => {
    for (const eligible of [true, false]) {
      const { link, store, revoked } = setup({ authToken: token("a"), refreshToken: "r", sessionId: "s", eventQueue: [1] });
      const reply = await link.handle(web("b", { eligible }));
      expect(reply.state).toBe(eligible ? "consent_required" : "ineligible");
      expect(store).toMatchObject({ authToken: "", refreshToken: "", sessionId: null, eventQueue: [1] });
      expect(revoked).toEqual([`Bearer ${token("a")}`]);
    }
  });

  it("disconnects on website sign-out, and only asks the server for a hand-made connection", async () => {
    const auto = setup({ authToken: token("a"), webLinkedUser: "a", ...known });
    expect(await auto.link.handle(web(null))).toEqual({ state: "off" });
    expect(auto.store).toMatchObject({ authToken: "", deviceKeys: { a: KEY } });
    const manual = setup({ authToken: token("a") });
    await manual.link.handle(web(null));
    expect(manual.store.authToken).toBe(token("a"));
  });

  it("gets a new session when the old one was revoked", async () => {
    const { link, t } = setup({ authToken: token("a"), refreshToken: "r", ...known });
    t.status = "unauthenticated";
    expect((await link.handle(web("a"))).state).toBe("connecting");
  });

  it("keeps the connection and says reconnecting when the server cannot be reached", async () => {
    const { link, store, t } = setup({ authToken: token("a") });
    t.status = null;
    expect(await link.handle(web("a"))).toEqual({ state: "reconnecting" });
    expect(store.authToken).toBe(token("a"));
  });

  it("issues nothing for other roles", async () => {
    expect(await setup().link.handle(web("m", { eligible: false }))).toEqual({ state: "ineligible" });
  });

  it("shows a pending account as waiting, not connected", async () => {
    const { link, t } = setup({ authToken: token("a") });
    t.status = "pending";
    expect(await link.handle(web("a"))).toEqual({ state: "waiting" });
  });

  it("listens only to the top frame of the configured server", () => {
    const sender = { id: "ext", tab: {}, frameId: 0, url: `${SERVER}/member` };
    expect(isServerPage(sender, "ext", SERVER)).toBe(true);
    expect(isServerPage({ ...sender, url: "https://evil.test/member" }, "ext", SERVER)).toBe(false);
    expect(isServerPage({ ...sender, id: "other" }, "ext", SERVER)).toBe(false);
    expect(isServerPage({ ...sender, frameId: 3 }, "ext", SERVER)).toBe(false);
    expect(isServerPage({ ...sender, tab: undefined }, "ext", SERVER)).toBe(false);
  });
});

describe("website side", () => {
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetcher = vi.fn();
  beforeEach(() => fetcher.mockReset());

  it("fetches a code only when asked and only with agreement", async () => {
    const ask = vi.fn(async () => ({ state: "consent_required", challenge: "x" }) as ExtensionReply);
    fetcher.mockResolvedValue(respond({ userId: "a", eligible: true }));
    expect((await syncExtension(ask, null, fetcher))?.state).toBe("consent_required");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("ignores an agreement clicked for someone no longer signed in", async () => {
    const ask = vi.fn(async () => ({ state: "consent_required", challenge: "x" }) as ExtensionReply);
    fetcher.mockResolvedValue(respond({ userId: "b", eligible: true }));
    await syncExtension(ask, "a", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the server cannot say who is signed in", async () => {
    const ask = vi.fn();
    fetcher.mockResolvedValue(respond({}, 503));
    expect(await syncExtension(ask, null, fetcher)).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("web grant rules", () => {
  it("accepts only extension origins", () => {
    expect(trustedExtensionOrigin("chrome-extension://okgjcdhmldmbigdggphijoagcbmkdifb")).toBe(true);
    expect(trustedExtensionOrigin("moz-extension://3f2b8c1e-1111-2222-3333-444455556666")).toBe(true);
    for (const bad of [null, "null", SERVER, `chrome-extension://${"a".repeat(32)}`]) {
      expect(trustedExtensionOrigin(bad), String(bad)).toBe(false);
    }
  });

  it("a web code cannot be traded as a redirect code", () => {
    const challenge = challengeFromVerifier("v".repeat(43));
    expect(hashAuthCode("c", challenge, WEB_GRANT)).not.toBe(
      hashAuthCode("c", challenge, "https://okgjcdhmldmbigdggphijoagcbmkdifb.chromiumapp.org/trackme"),
    );
  });
});
