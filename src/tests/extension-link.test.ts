import { createHash, webcrypto } from "node:crypto";
import { createRequire } from "module";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WEB_GRANT, challengeFromVerifier, hashAuthCode, trustedExtensionOrigin } from "@/lib/extension-oauth";
import { syncExtension, type ExtensionReply } from "@/lib/extension-link";

const require = createRequire(import.meta.url);
const { createWebLink, isServerPage } = require("../../extension/sync-engine.js") as {
  createWebLink: (deps: unknown) => { handle: (m: unknown) => Promise<ExtensionReply> };
  isServerPage: (sender: unknown, id: string, server: string) => boolean;
};

const SERVER = "https://trackme.test";
const token = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;
const web = (userId: string | null, extra: object = {}) => ({
  type: "session",
  web: { userId, eligible: true, consented: true, ...extra },
});

function setup(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  const t = { now: 1_000_000, status: "approved" as string | null, user: "a", offline: false, exchanges: 0, looked: 0 };
  const revoked: string[] = [];
  const link = createWebLink({
    getStorage: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, store[k]])),
    setStorage: async (items: Record<string, unknown>) => void Object.assign(store, items),
    crypto: webcrypto,
    now: () => t.now,
    defaultServerUrl: SERVER,
    verifyAccount: async () => ({ status: store.authToken ? t.status : "unauthenticated" }),
    onConnected: async () => void t.looked++,
    fetch: async (url: string, init: { body: string }) => {
      if (t.offline) throw new TypeError("offline");
      if (url.endsWith("/revoke")) {
        revoked.push((init as unknown as { headers: { Authorization: string } }).headers.Authorization);
        return new Response(null, { status: 204 });
      }
      t.exchanges++;
      expect(url).toBe(`${SERVER}/api/v1/extension/authorize/token`);
      const body = JSON.parse(init.body);
      expect(body.grant).toBe("web");
      return new Response(JSON.stringify({ accessToken: token(t.user), refreshToken: "r", expiresAt: 9 }), { status: 200 });
    },
  });
  return { link, store, t, revoked };
}

describe("extension side of the automatic connection", () => {
  it("sends a challenge, trades the code and reports connected only after the server confirms", async () => {
    const { link, store, t } = setup();
    const first = await link.handle(web("a"));
    expect(first.state).toBe("connecting");
    const verifier = (store.webGrant as { verifier: string }).verifier;
    expect(first.challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "connected" });
    expect(store).toMatchObject({ refreshToken: "r", webLinkedUser: "a", webGrant: null });
    expect(t.looked).toBe(1);
    expect(await link.handle(web("a"))).toEqual({ state: "connected" });
  });

  it("asks once for many tabs, and backs off after failures instead of looping", async () => {
    const { link, t } = setup();
    expect((await link.handle(web("a"))).challenge).toBeTruthy();
    expect(await link.handle(web("a"))).toEqual({ state: "connecting" });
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

  it("refuses a session for another account", async () => {
    const { link, store, t } = setup();
    await link.handle(web("a"));
    t.user = "intruder";
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "auth_required" });
    expect(store.authToken).toBeUndefined();
  });

  it("a Disconnect pressed during the exchange wins", async () => {
    const { link, store } = setup();
    await link.handle(web("a"));
    store.autoConnectOff = ["a"];
    expect(await link.handle({ type: "grant", code: "c" })).toEqual({ state: "disconnected" });
    expect(store.authToken).toBeUndefined();
  });

  it("drops the old account at once when someone else is signed in", async () => {
    for (const eligible of [true, false]) {
      const { link, store, revoked } = setup({ authToken: token("a"), refreshToken: "r", sessionId: "s", eventQueue: [1] });
      const reply = await link.handle(web("b", { eligible }));
      expect(reply.state).toBe(eligible ? "connecting" : "ineligible");
      expect(store).toMatchObject({ authToken: "", refreshToken: "", sessionId: null, eventQueue: [1] });
      expect(revoked).toEqual([`Bearer ${token("a")}`]);
    }
  });

  it("disconnects on website sign-out, and only asks the server for a hand-made connection", async () => {
    const auto = setup({ authToken: token("a"), webLinkedUser: "a" });
    expect(await auto.link.handle(web(null))).toEqual({ state: "off" });
    expect(auto.store.authToken).toBe("");
    const manual = setup({ authToken: token("a") });
    await manual.link.handle(web(null));
    expect(manual.store.authToken).toBe(token("a"));
  });

  it("gets a new session when the old one was revoked", async () => {
    const { link, t } = setup({ authToken: token("a"), refreshToken: "r" });
    t.status = "unauthenticated";
    expect((await link.handle(web("a"))).challenge).toBeTruthy();
  });

  it("keeps the connection and says reconnecting when the server cannot be reached", async () => {
    const { link, store, t } = setup({ authToken: token("a") });
    t.status = null;
    expect(await link.handle(web("a"))).toEqual({ state: "reconnecting" });
    expect(store.authToken).toBe(token("a"));
  });

  it("keeps Disconnect through sign-out and other accounts, until that person reconnects", async () => {
    const { link } = setup({ autoConnectOff: ["a"] });
    await link.handle(web(null));
    await link.handle(web("b"));
    await link.handle({ type: "retry", userId: "b" });
    expect(await link.handle(web("a"))).toEqual({ state: "disconnected" });
    await link.handle({ type: "retry", userId: "a" });
    expect((await link.handle(web("a"))).challenge).toBeTruthy();
  });

  it("asks the page to withdraw the agreement only while the server has not heard", async () => {
    const { link } = setup({ autoConnectOff: ["a"], withdrawPending: ["a"] });
    expect(await link.handle(web("a"))).toEqual({ state: "disconnected", withdraw: true });
    await link.handle({ type: "withdrawn", userId: "a" });
    expect(await link.handle(web("a"))).toEqual({ state: "disconnected" });
  });

  it("remembers every offline Disconnect, and drops one the server no longer needs", async () => {
    const { link, store } = setup({ autoConnectOff: ["a", "b"], withdrawPending: ["a", "b"] });
    expect(await link.handle(web("b"))).toEqual({ state: "disconnected", withdraw: true });
    expect(await link.handle(web("a"))).toEqual({ state: "disconnected", withdraw: true });
    expect(await link.handle(web("a", { consented: false }))).toEqual({ state: "disconnected" });
    expect(store.withdrawPending).toEqual(["b"]);
  });

  it("waits longer each time the website cannot get a code", async () => {
    const { link, t } = setup();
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

  it("asks for agreement first and issues nothing for other roles", async () => {
    const { link } = setup();
    const ask = await link.handle(web("a", { consented: false }));
    expect(ask).toMatchObject({ state: "consent_required", challenge: expect.any(String) });
    expect(await link.handle(web("a", { consented: false }))).toEqual(ask);
    expect(await link.handle(web("m", { eligible: false }))).toEqual({ state: "ineligible" });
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
    fetcher.mockResolvedValue(respond({ userId: "a", eligible: true, consented: false }));
    expect((await syncExtension(ask, null, fetcher))?.state).toBe("consent_required");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("ignores an agreement clicked for someone no longer signed in", async () => {
    const ask = vi.fn(async () => ({ state: "consent_required", challenge: "x" }) as ExtensionReply);
    fetcher.mockResolvedValue(respond({ userId: "b", eligible: true, consented: false }));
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
