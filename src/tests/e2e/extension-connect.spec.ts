import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createOrg, createUser, db, expect, PASSWORD, test, type TestUser } from "./helpers";
import { E2E } from "./keys";
import { vaultGet, vaultSet } from "./vault";

/** Browser sign-in for the extension against the real local Auth service. Test accounts only. */

const EXT_ID = "okgjcdhmldmbigdggphijoagcbmkdifb";
const REDIRECT = `https://${EXT_ID}.chromiumapp.org/trackme`;
const b64u = (b: Buffer) => b.toString("base64url");

function pkce() {
  const verifier = b64u(randomBytes(32));
  return { verifier, challenge: b64u(createHash("sha256").update(verifier).digest()), state: b64u(randomBytes(16)) };
}
const authorizeUrl = (p: { challenge: string; state: string }, redirect = REDIRECT) =>
  `/extension/authorize?${new URLSearchParams({
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: p.challenge,
    redirect_uri: redirect,
    state: p.state,
  })}`;

test.describe("extension browser sign-in (web side)", () => {
  let member: TestUser;
  test.beforeAll(async () => {
    const org = await createOrg({ requireApproval: false });
    member = await createUser({ role: "member", approved: true, orgId: org.id });
  });

  test("sign in, consent, redirect with code, exchange once, session works", async ({ page, request }) => {
    const p = pkce();
    let redirected = null as URL | null;
    await page.route("https://*.chromiumapp.org/**", (route) => {
      redirected = new URL(route.request().url());
      return route.fulfill({ status: 200, body: "ok" });
    });

    await page.goto(authorizeUrl(p));
    await page.getByRole("link", { name: "Sign in" }).click();
    await page.locator('input[name="username"]').fill(member.username);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    // Back on the consent page, signed in, with the request intact.
    await expect(page.getByRole("heading", { name: "Connect the extension?" })).toBeVisible();
    await expect(page.getByText(member.email)).toBeVisible();
    await page.getByRole("button", { name: "Agree and connect" }).click();
    await expect.poll(() => (redirected ? redirected.origin + redirected.pathname : "")).toBe(REDIRECT);
    expect(redirected!.searchParams.get("state")).toBe(p.state);
    const code = redirected!.searchParams.get("code")!;

    // Only a hash is stored.
    const stored = await db().query("SELECT code_hash FROM public.extension_pairing_codes WHERE user_id=$1", [member.id]);
    expect(JSON.stringify(stored.rows)).not.toContain(code);

    const exchange = (body: object) => request.post(`${E2E.appUrl}/api/v1/extension/authorize/token`, { data: body });
    expect((await exchange({ code, codeVerifier: "x".repeat(50), redirectUri: REDIRECT })).status()).toBe(400);
    const ok = await exchange({ code, codeVerifier: p.verifier, redirectUri: REDIRECT });
    expect(ok.status()).toBe(200);
    const session = await ok.json();
    expect((await exchange({ code, codeVerifier: p.verifier, redirectUri: REDIRECT })).status()).toBe(400);

    const status = await request.get(`${E2E.appUrl}/api/v1/auth/status`, { headers: { Authorization: `Bearer ${session.accessToken}` } });
    expect(await status.json()).toMatchObject({ authenticated: true, status: "approved", canTrack: true });
    // The session refreshes like a manually paired one.
    const refreshed = await request.post(`${E2E.appUrl}/api/v1/extension/refresh`, { data: { refreshToken: session.refreshToken } });
    expect(refreshed.status()).toBe(200);
  });

  test("a redirect address that is not on the list is refused and never visited", async ({ page }) => {
    const p = pkce();
    let visited = false;
    await page.route("https://evil.example/**", (route) => ((visited = true), route.abort()));
    await page.goto(authorizeUrl(p, "https://evil.example/trackme"));
    await expect(page.getByText("This link can't be used")).toBeVisible();
    expect(visited).toBe(false);
  });

  test("Cancel returns access_denied and issues no code", async ({ page }) => {
    const p = pkce();
    let redirected = null as URL | null;
    await page.route("https://*.chromiumapp.org/**", (route) => ((redirected = new URL(route.request().url())), route.fulfill({ status: 200, body: "ok" })));
    await page.goto("/login");
    await page.locator('input[name="username"]').fill(member.username);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/member/);
    await page.goto(authorizeUrl(p));
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.poll(() => redirected?.searchParams.get("error")).toBe("access_denied");
    const rows = await db().query("SELECT 1 FROM public.extension_pairing_codes WHERE user_id=$1 AND used_at IS NULL AND expires_at > now()", [member.id]);
    expect(rows.rowCount).toBe(0);
  });

  test("a pending account may connect but is told tracking stays off, and the server still refuses tracking", async ({ page, request }) => {
    const pending = await createUser({ role: "member", approved: false });
    const p = pkce();
    let redirected = null as URL | null;
    await page.route("https://*.chromiumapp.org/**", (route) => ((redirected = new URL(route.request().url())), route.fulfill({ status: 200, body: "ok" })));
    await page.goto("/login");
    await page.locator('input[name="username"]').fill(pending.username);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/pending/);
    await page.goto(authorizeUrl(p));
    await expect(page.getByText(/waiting for approval/i)).toBeVisible();
    await page.getByRole("button", { name: "Agree and connect" }).click();
    await expect.poll(() => redirected?.searchParams.get("code")).toBeTruthy();
    const res = await request.post(`${E2E.appUrl}/api/v1/extension/authorize/token`, {
      data: { code: redirected!.searchParams.get("code"), codeVerifier: p.verifier, redirectUri: REDIRECT },
    });
    const session = await res.json();
    const status = await (await request.get(`${E2E.appUrl}/api/v1/auth/status`, { headers: { Authorization: `Bearer ${session.accessToken}` } })).json();
    expect(status).toMatchObject({ status: "pending", canTrack: false });
    const sync = await request.post(`${E2E.appUrl}/api/v1/events/sync`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      data: { events: [] },
    });
    expect([401, 403]).toContain(sync.status());
  });

  test("a code expires", async ({ page, request }) => {
    const p = pkce();
    let redirected = null as URL | null;
    await page.route("https://*.chromiumapp.org/**", (route) => ((redirected = new URL(route.request().url())), route.fulfill({ status: 200, body: "ok" })));
    await page.goto("/login");
    await page.locator('input[name="username"]').fill(member.username);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/member/);
    await page.goto(authorizeUrl(p));
    await page.getByRole("button", { name: "Agree and connect" }).click();
    await expect.poll(() => redirected?.searchParams.get("code")).toBeTruthy();
    await db().query("UPDATE public.extension_pairing_codes SET expires_at = now() - interval '1 second' WHERE user_id=$1", [member.id]);
    const res = await request.post(`${E2E.appUrl}/api/v1/extension/authorize/token`, {
      data: { code: redirected!.searchParams.get("code"), codeVerifier: p.verifier, redirectUri: REDIRECT },
    });
    expect(res.status()).toBe(400);
  });

  test("manual pairing still works", async ({ page, request }) => {
    await page.goto("/login");
    await page.locator('input[name="username"]').fill(member.username);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/member/);
    // No code without agreeing, then the page shows the disclosure and gives one.
    expect((await page.request.post("/api/v1/extension/pair", { headers: { origin: E2E.appUrl } })).status()).toBe(400);
    await page.goto("/extension");
    await expect(page.getByText("Managers of your team can see this activity and a productivity percentage worked out from it.").filter({ visible: true })).toBeVisible();
    const answer = page.waitForResponse("**/api/v1/extension/pair");
    await page.getByRole("button", { name: "Agree and get code" }).click();
    const pair = await answer;
    expect(pair.status()).toBe(200);
    const { code } = await pair.json();
    const res = await request.post(`${E2E.appUrl}/api/v1/extension/pair/exchange`, { data: { code } });
    expect(res.status()).toBe(200);
    expect((await res.json()).accessToken).toBeTruthy();
  });
});

test.describe("extension browser sign-in (real extension in Chromium)", () => {
  test("Connect to TrackMe signs in through the consent page and the worker stores a refreshable session", async ({}, testInfo) => {
    test.setTimeout(120_000);
    const org = await createOrg({ requireApproval: false });
    const user = await createUser({ role: "member", approved: true, orgId: org.id });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-ext-"));
    const extensionDir = path.resolve(__dirname, "../../../extension");
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    });
    try {
      let [worker] = context.serviceWorkers();
      worker ??= await context.waitForEvent("serviceworker", { timeout: 20_000 });
      expect(new URL(worker.url()).host).toBe(EXT_ID); // the pinned key gives the allowlisted id
      await worker.evaluate(vaultSet, { serverUrl: E2E.appUrl });

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${EXT_ID}/popup.html`);
      const authWindow = context.waitForEvent("page", { predicate: (p) => p.url().includes("/extension/authorize") || p.url().includes("/login"), timeout: 30_000 });
      await expect(popup.getByRole("button", { name: "Connect to TrackMe" })).toBeDisabled();
      await expect(popup.getByRole("button", { name: "Connect", exact: true })).toBeDisabled();
      await popup.getByRole("checkbox", { name: "I understand and agree to this tracking" }).check();
      await popup.getByRole("button", { name: "Connect to TrackMe" }).click();
      const win = await authWindow;
      await win.waitForLoadState();
      await win.getByRole("link", { name: "Sign in" }).click();
      await win.locator('input[name="username"]').fill(user.username);
      await win.locator('input[name="password"]').fill(PASSWORD);
      await win.getByRole("button", { name: /^sign in$/i }).click();
      await win.getByRole("button", { name: "Agree and connect" }).click();

      await expect
        .poll(() => worker.evaluate(vaultGet, ["authToken", "refreshToken", "approvalStatus"]), { timeout: 30_000 })
        .toMatchObject({ approvalStatus: "approved" });
      const stored = await worker.evaluate(vaultGet, ["authToken", "refreshToken"]);
      for (const token of Object.values(stored)) expect(token).toMatch(/^tmx1\./);
      const status = await fetch(`${E2E.appUrl}/api/v1/auth/status`, { headers: { Authorization: `Bearer ${stored.authToken}` } });
      expect(await status.json()).toMatchObject({ authenticated: true, canTrack: true });

      // M2.0 in a real browser, on this test account only: an expired access token is
      // refreshed in place, and a server that cannot be reached never clears the connection.
      const check = () =>
        popup.evaluate(() => new Promise((resolve) => chrome.runtime.sendMessage({ type: "CHECK_APPROVAL" }, resolve)));
      await worker.evaluate(vaultSet, { authToken: "expired.invalid.token", tokenExpiresAt: 1 });
      expect(await check()).toMatchObject({ success: true, authenticated: true, approvalStatus: "approved" });
      const renewed = await worker.evaluate(vaultGet, ["authToken", "refreshToken"]);
      expect(renewed.authToken).not.toBe("expired.invalid.token");
      expect(renewed.refreshToken).not.toBe(stored.refreshToken); // the old one was used up and replaced

      await worker.evaluate(vaultSet, { serverUrl: "http://127.0.0.1:9" });
      expect(await check()).toMatchObject({ success: false });
      expect(await worker.evaluate(vaultGet, ["authToken", "refreshToken"])).toEqual(renewed);
      await testInfo.attach("result", { body: "real extension sign-in and refresh completed" });
    } finally {
      await context.close();
      fs.rmSync(profile, { recursive: true, force: true });
    }
  });
});
