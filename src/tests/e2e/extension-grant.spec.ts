import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type APIRequestContext } from "@playwright/test";
import { createOrg, createUser, db, expect, login, test } from "./helpers";
import { E2E } from "./keys";

/** The automatic connection's server rules, against the real Auth service and database. */
const EXTENSION = "chrome-extension://okgjcdhmldmbigdggphijoagcbmkdifb";

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}
const exchange = (request: APIRequestContext, code: string, verifier: string, origin = EXTENSION) =>
  request.post(`${E2E.appUrl}/api/v1/extension/authorize/token`, {
    headers: { origin },
    data: { grant: "web", code, codeVerifier: verifier },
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
  const issue = async () => {
    const p = pkce();
    const res = await grant({ codeChallenge: p.challenge, agreed: true, userId: member.id });
    expect(res.status()).toBe(200);
    return { ...p, code: (await res.json()).code as string };
  };

  expect((await grant({ codeChallenge: pkce().challenge, agreed: true, userId: member.id }, "https://evil.example")).status()).toBe(403);
  expect((await grant({ codeChallenge: pkce().challenge })).status()).toBe(400); // nothing agreed yet

  const one = await issue();
  expect((await exchange(request, one.code, one.verifier, "https://evil.example")).status()).toBe(400);
  expect((await exchange(request, one.code, one.verifier, E2E.appUrl)).status()).toBe(400);
  expect((await exchange(request, one.code, pkce().verifier)).status()).toBe(400);
  // Eight at once: exactly one wins, and it cannot be used again.
  const race = await Promise.all(Array.from({ length: 8 }, () => exchange(request, one.code, one.verifier)));
  expect(race.map((r) => r.status()).filter((s) => s === 200)).toHaveLength(1);
  expect((await exchange(request, one.code, one.verifier)).status()).toBe(400);
  const session = await race.find((r) => r.status() === 200)!.json();

  const late = await issue();
  await db().query("UPDATE public.extension_pairing_codes SET expires_at = now() - interval '1 second' WHERE user_id=$1", [member.id]);
  expect((await exchange(request, late.code, late.verifier)).status()).toBe(400);

  // An extension session cannot mint more: the grant route reads the cookie only.
  const bearer = await request.post(`${E2E.appUrl}/api/v1/extension/grant`, {
    headers: { origin: E2E.appUrl, authorization: `Bearer ${session.accessToken}` },
    data: { codeChallenge: pkce().challenge },
  });
  expect(bearer.status()).toBe(403);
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
  expect(asCookie.status()).toBe(403);

  const revoke = await request.post(`${E2E.appUrl}/api/v1/extension/revoke`, {
    headers: { authorization: `Bearer ${session.accessToken}` },
    data: { withdraw: true },
  });
  expect(revoke.status()).toBe(204);
  const status = await request.get(`${E2E.appUrl}/api/v1/auth/status`, { headers: { authorization: `Bearer ${session.accessToken}` } });
  expect(await status.json()).toMatchObject({ authenticated: false });
  const refresh = await request.post(`${E2E.appUrl}/api/v1/extension/refresh`, { data: { refreshToken: session.refreshToken } });
  expect(refresh.status()).toBe(401);
  // The website stays signed in, and has to ask for agreement again.
  expect(await (await page.request.get("/api/v1/extension/grant")).json()).toMatchObject({ userId: member.id, consented: false });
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
    await worker.evaluate(() => chrome.storage.local.set({ authToken: "secret" }));
    const page = await context.newPage();
    await page.goto(`${E2E.appUrl}/login`);
    // Run in the same isolated world as bridge.js.
    const seen = await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url: url.replace(/:\d+$/, "") + "/*" });
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id! },
        func: () => chrome.storage.local.get("authToken").then((v) => JSON.stringify(v), () => "refused"),
      });
      return result;
    }, E2E.appUrl);
    expect(seen).toBe("refused");
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
