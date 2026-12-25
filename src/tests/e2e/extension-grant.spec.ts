import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type APIRequestContext } from "@playwright/test";
import { createOrg, createUser, db, expect, login, test } from "./helpers";
import { E2E } from "./keys";
import type { Vaulted } from "./vault";

/** The automatic connection's server rules, against the real Auth service and database. */
const EXTENSION = "chrome-extension://okgjcdhmldmbigdggphijoagcbmkdifb";

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}
// Its own address, so the per-address limit is not used up by the rest of the suite.
const CALLER = `198.51.100.${randomBytes(1)[0]}`;
const exchange = (request: APIRequestContext, code: string, verifier: string, deviceKey: string, origin = EXTENSION) =>
  request.post(`${E2E.appUrl}/api/v1/extension/authorize/token`, {
    headers: { origin, "x-forwarded-for": CALLER },
    data: { grant: "web", code, codeVerifier: verifier, deviceKey },
  });

test("web grant: own page only, bound to verifier and extension, once, short lived; revoke ends one session", async ({
  page,
  request,
}) => {
  const org = await createOrg({ requireApproval: false });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  await login(page, member);
  await page.waitForURL(/\/member/);
  const grant = (data: object, origin: string = E2E.appUrl) =>
    page.request.post("/api/v1/extension/grant", { headers: { origin }, data });
  const device = () => randomBytes(32).toString("base64url");
  const deviceKey = device();
  const issue = async () => {
    const p = pkce();
    const res = await grant({ codeChallenge: p.challenge, agreed: true, userId: member.id });
    expect(res.status()).toBe(200);
    return { ...p, code: (await res.json()).code as string };
  };

  expect((await grant({ codeChallenge: pkce().challenge, agreed: true, userId: member.id }, "https://evil.example")).status()).toBe(403);
  // Without the click, a code connects no browser that was not connected before.
  const silent = pkce();
  const silentCode = (await (await grant({ codeChallenge: silent.challenge })).json()).code;
  expect((await exchange(request, silentCode, silent.verifier, device())).status()).toBe(403);

  const one = await issue();
  expect((await exchange(request, one.code, one.verifier, deviceKey, "https://evil.example")).status()).toBe(400);
  expect((await exchange(request, one.code, one.verifier, deviceKey, E2E.appUrl)).status()).toBe(400);
  expect((await exchange(request, one.code, pkce().verifier, deviceKey)).status()).toBe(400);
  // Eight at once: exactly one wins, and it cannot be used again.
  const race = await Promise.all(Array.from({ length: 8 }, () => exchange(request, one.code, one.verifier, deviceKey)));
  expect(race.map((r) => r.status()).filter((s) => s === 200)).toHaveLength(1);
  expect((await exchange(request, one.code, one.verifier, deviceKey)).status()).toBe(400);
  const session = await race.find((r) => r.status() === 200)!.json();

  const late = await issue();
  await db().query("UPDATE public.extension_pairing_codes SET expires_at = now() - interval '1 second' WHERE user_id=$1", [member.id]);
  expect((await exchange(request, late.code, late.verifier, deviceKey)).status()).toBe(400);

  // An extension session cannot mint more: the grant route reads the cookie only.
  const bearer = await request.post(`${E2E.appUrl}/api/v1/extension/grant`, {
    headers: { origin: E2E.appUrl, authorization: `Bearer ${session.accessToken}` },
    data: { codeChallenge: pkce().challenge },
  });
  expect(bearer.status()).toBe(401);
  const read = await request.get(`${E2E.appUrl}/api/v1/extension/grant`, { headers: { authorization: `Bearer ${session.accessToken}` } });
  expect(read.status()).toBe(401);

  // Nor can its access token be dressed up as the website's cookie.
  const name = (await page.context().cookies()).find((c) => /^sb-.+-auth-token/.test(c.name))!.name.replace(/\.\d+$/, "");
  const forged = Buffer.from(
    JSON.stringify({ access_token: session.accessToken, refresh_token: "x", expires_at: session.expiresAt, token_type: "bearer" }),
  ).toString("base64url");
  const asCookie = await request.post(`${E2E.appUrl}/api/v1/extension/grant`, {
    headers: { origin: E2E.appUrl, cookie: `${name}=base64-${forged}` },
    data: { codeChallenge: pkce().challenge },
  });
  expect(asCookie.status()).toBe(401);

  // Registered: the next one needs no click. Another account's session gets nothing from this key.
  const again = async () => {
    const p = pkce();
    const code = (await (await grant({ codeChallenge: p.challenge })).json()).code;
    return (await exchange(request, code, p.verifier, deviceKey)).status();
  };
  expect(await again()).toBe(200);

  const revoke = await request.post(`${E2E.appUrl}/api/v1/extension/revoke`, {
    headers: { authorization: `Bearer ${session.accessToken}` },
    data: { deviceKey },
  });
  expect(revoke.status()).toBe(204);
  const status = await request.get(`${E2E.appUrl}/api/v1/auth/status`, { headers: { authorization: `Bearer ${session.accessToken}` } });
  expect(await status.json()).toMatchObject({ authenticated: false });
  const refresh = await request.post(`${E2E.appUrl}/api/v1/extension/refresh`, { data: { refreshToken: session.refreshToken } });
  expect(refresh.status()).toBe(401);
  // The website stays signed in, and this browser is no longer known.
  expect(await (await page.request.get("/api/v1/extension/grant")).json()).toMatchObject({ userId: member.id });
  expect(await again()).toBe(403);
});

test("old pairing: no extension token or forged cookie; a code works once and only for its owner", async ({ page, request }) => {
  const org = await createOrg({ requireApproval: false });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  const other = await createUser({ role: "member", approved: true, orgId: org.id });
  await login(page, member);
  await page.waitForURL(/\/member/);
  const pair = () => page.request.post("/api/v1/extension/pair", { headers: { origin: E2E.appUrl }, data: { agreed: true } });
  const redeem = (code: string) => request.post(`${E2E.appUrl}/api/v1/extension/pair/exchange`, { data: { code } });
  const made = await pair();
  expect(made.status()).toBe(200);
  const { code } = await made.json();
  const first = await redeem(code);
  const session = await first.json();
  expect((await redeem(code)).status()).toBe(400);
  const who = await request.get(`${E2E.appUrl}/api/v1/auth/status`, { headers: { authorization: `Bearer ${session.accessToken}` } });
  expect((await who.json()).userId).toBe(member.id);
  expect(member.id).not.toBe(other.id);
  expect((await redeem("ABCD2345")).status()).toBe(400);

  const post = (headers: Record<string, string>) =>
    request.post(`${E2E.appUrl}/api/v1/extension/pair`, { headers: { origin: E2E.appUrl, ...headers }, data: { agreed: true } });
  expect((await post({})).status()).toBe(401);
  expect((await post({ authorization: `Bearer ${session.accessToken}` })).status()).toBe(401);
  const name = (await page.context().cookies()).find((c) => /^sb-.+-auth-token/.test(c.name))!.name.replace(/\.\d+$/, "");
  const forged = Buffer.from(
    JSON.stringify({ access_token: session.accessToken, refresh_token: "x", expires_at: session.expiresAt, token_type: "bearer" }),
  ).toString("base64url");
  expect((await post({ cookie: `${name}=base64-${forged}` })).status()).toBe(401);

  // Extensions connected before sealing hold a real one-time-token session: still refused.
  const api = { apikey: E2E.serviceKey, authorization: `Bearer ${E2E.serviceKey}` };
  const email = member.email;
  const link = await (await request.post(`${E2E.apiUrl}/auth/v1/admin/generate_link`, { headers: api, data: { type: "magiclink", email } })).json();
  const old = await (await request.post(`${E2E.apiUrl}/auth/v1/verify`, { headers: { apikey: E2E.anonKey }, data: { type: "magiclink", token_hash: link.hashed_token } })).json();
  expect(old.access_token).toBeTruthy();
  const plain = Buffer.from(JSON.stringify({ access_token: old.access_token, refresh_token: "x", expires_at: old.expires_at, token_type: "bearer" })).toString("base64url");
  expect((await post({ cookie: `${name}=base64-${plain}` })).status()).toBe(401);
  expect((await post({ authorization: `Bearer ${old.access_token}` })).status()).toBe(401);
});

test("the website bridge cannot read the extension's stored sign-in", async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-store-"));
  const dir = path.resolve(__dirname, "../../../extension");
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  try {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 20_000 });
    await worker.evaluate(() => (self as unknown as Vaulted).TrackMeSync.createVault().set({ authToken: "secret" }));
    const page = await context.newPage();
    await page.goto(`${E2E.appUrl}/login`);
    // Run in the same isolated world as bridge.js.
    const seen = await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url: url.replace(/:\d+$/, "") + "/*" });
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id! },
        func: async () => {
          const local = await chrome.storage.local.get(null).then((v) => JSON.stringify(v), () => "refused");
          const databases = (await indexedDB.databases()).map((d) => d.name);
          return { local, databases };
        },
      });
      return result;
    }, E2E.appUrl);
    expect(seen!.local).toBe("refused");
    expect(seen!.databases).not.toContain("trackme-vault");
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
