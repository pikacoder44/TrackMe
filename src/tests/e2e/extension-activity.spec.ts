import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createOrg, createUser, db, expect, login, test, tokenFor } from "./helpers";
import { E2E } from "./keys";

/** One real tick: real extension in Chromium -> real sync route -> database -> manager dashboard. Test accounts only. */

const EXT_ID = "okgjcdhmldmbigdggphijoagcbmkdifb";

test("a real browser tick reaches the manager with app and title, and never a page address", async ({ page }) => {
  test.setTimeout(120_000);
  const org = await createOrg({ requireApproval: false });
  const manager = await createUser({ role: "manager", orgId: org.id });
  const member = await createUser({ role: "member", approved: true, orgId: org.id, name: "Real Tick" });
  const token = await tokenFor(member);
  const clockIn = await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  expect(clockIn.ok).toBe(true);

  // A page the browser really visits, with a secret in its address.
  const site = http.createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<title>Quarterly Plan - Docs</title><body>hi</body>");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const port = (site.address() as { port: number }).port;

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-act-"));
  const extensionDir = path.resolve(__dirname, "../../../extension");
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  try {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 20_000 });
    expect(new URL(worker.url()).host).toBe(EXT_ID);
    await worker.evaluate(
      ([url, authToken]) =>
        chrome.storage.local.set({ serverUrl: url, authToken, approvalStatus: "approved", tokenExpiresAt: Math.floor(Date.now() / 1000) + 3000 }),
      [E2E.appUrl, token],
    );
    const tab = await context.newPage();
    await tab.goto(`http://127.0.0.1:${port}/reports/q3?token=SECRET123&email=a@b.c#frag`);
    await tab.bringToFront();

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${EXT_ID}/popup.html`);
    // Reconcile with the server (finds the open shift), then record a tick of the browser tab.
    await popup.evaluate(() => new Promise((r) => chrome.runtime.sendMessage({ type: "POPUP_OPENED" }, r)));
    await tab.bringToFront();
    await popup.close();
    await worker.evaluate(() => new Promise((r) => chrome.runtime.sendMessage({ type: "CAPTURE_TICK", reason: "e2e" }, r)));

    await expect
      .poll(async () => (await db().query("SELECT count(*)::int AS n FROM public.activity_events WHERE user_id=$1", [member.id])).rows[0].n, { timeout: 30_000 })
      .toBeGreaterThan(0);
    const rows = (await db().query("SELECT event_type, app_name, window_title, payload, session_id FROM public.activity_events WHERE user_id=$1", [member.id])).rows;
    const row = rows.find((r) => r.window_title?.includes("Quarterly")) ?? rows[0];
    expect(row.window_title).toContain("Quarterly Plan");
    expect(row.session_id).not.toBeNull();
    expect(JSON.stringify(rows)).not.toContain("SECRET123");
    expect(JSON.stringify(rows)).not.toContain("/reports/q3");

    await login(page, manager);
    await expect(page).toHaveURL(/\/manager/);
    const li = page.locator("li", { hasText: "Real Tick" });
    await expect(li).toContainText("Working");
    await expect(li).toContainText("Quarterly Plan");
    await expect(li).toContainText("Localhost / Dev Server");
    expect(await page.content()).not.toContain("SECRET123");
  } finally {
    await context.close();
    site.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

test("sync stores a tick once however often it is resent, and keeps no page address", async () => {
  const org = await createOrg({ requireApproval: false });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  const token = await tokenFor(member);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const clock = await (await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, { method: "POST", headers, body: "{}" })).json();
  const session_id = clock.sessionId ?? clock.session?.sessionId ?? clock.state?.sessionId;
  const tick = (key: string) => ({
    idempotency_key: key,
    event_type: "active_tick",
    timestamp: new Date().toISOString(),
    app_name: "GitHub",
    window_title: "Pull request 42",
    payload: { domain: "github.com", url: "https://github.com/org/repo/pull/42?token=SECRET", reason: "e2e" },
  });
  const a = crypto.randomUUID();
  const send = (events: unknown[]) =>
    fetch(`${E2E.appUrl}/api/v1/events/sync`, { method: "POST", headers, body: JSON.stringify({ session_id, events }) });
  expect((await send([tick(a)])).status).toBe(200);
  const again = await send([tick(a), tick(crypto.randomUUID())]); // a retry plus one new event
  expect(again.status).toBe(200);
  expect(await again.json()).toMatchObject({ synced: 1 });
  const rows = (await db().query("SELECT app_name, window_title, payload, session_id FROM public.activity_events WHERE user_id=$1", [member.id])).rows;
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ app_name: "GitHub", window_title: "Pull request 42", payload: { domain: "github.com", reason: "e2e" } });
  expect(rows[0].session_id).toBe(session_id);
  expect(JSON.stringify(rows)).not.toMatch(/SECRET|pull\/42/);
});
