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

test("activity recorded on a break or after clock-out is not kept", async () => {
  const org = await createOrg({ requireApproval: false });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  const headers = { Authorization: `Bearer ${await tokenFor(member)}`, "Content-Type": "application/json" };
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${E2E.appUrl}/api/v1/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    expect(res.ok, path).toBe(true);
    return res.json();
  };
  const clock = await post("sessions/clock-in", {});
  const session_id = clock.sessionId ?? clock.session?.sessionId ?? clock.state?.sessionId;
  const tick = (title: string) => ({ idempotency_key: crypto.randomUUID(), event_type: "active_tick", timestamp: new Date().toISOString(), app_name: "GitHub", window_title: title });
  const send = (...events: unknown[]) => post("events/sync", { session_id, sent_at: new Date().toISOString(), events });

  const working = tick("working"); // sent only after the break has started
  await post("sessions/break", { session_id, type: "break_start" });
  expect(await send(working, tick("on break"))).toMatchObject({ synced: 1, rejected: 1 });
  await post("sessions/break", { session_id, type: "break_end" });
  const after = tick("back at work");
  await post("sessions/clock-out", { session_id });
  expect(await send(after, tick("off shift"))).toMatchObject({ synced: 1, rejected: 1 });
  const { rows } = await db().query("SELECT window_title FROM public.activity_events WHERE user_id=$1 AND event_type='active_tick' ORDER BY recorded_at", [member.id]);
  expect(rows.map((r) => r.window_title)).toEqual(["working", "back at work"]);
});

test("two people, one browser: what the first left unsent never reaches the second, and is still delivered to the first", async () => {
  test.setTimeout(120_000);
  const org = await createOrg({ requireApproval: false });
  const a = await createUser({ role: "member", approved: true, orgId: org.id });
  const b = await createUser({ role: "member", approved: true, orgId: org.id });
  const [tokenA, tokenB] = [await tokenFor(a), await tokenFor(b)];
  const shifts: Record<string, string> = {};
  for (const [user, token] of [[a, tokenA], [b, tokenB]] as const) {
    const res = await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}",
    });
    expect(res.ok).toBe(true);
    shifts[user.id] = (await db().query("SELECT id FROM public.work_sessions WHERE user_id=$1", [user.id])).rows[0].id;
  }
  const site = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<title>${req.url!.slice(1)} page</title><body>hi</body>`);
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const visit = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-ab-"));
  const extensionDir = path.resolve(__dirname, "../../../extension");
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  try {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 20_000 });
    const store = (items: Record<string, unknown>) => worker.evaluate((i) => chrome.storage.local.set(i), items);
    const get = (key: string) => worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key) as Promise<unknown>;
    const connect = (token: string) => store({ authToken: token, tokenExpiresAt: Math.floor(Date.now() / 1000) + 3000 });
    const shiftFound = (user: { id: string }) => expect.poll(() => get("sessionId"), { timeout: 45_000 }).toBe(shifts[user.id]);
    const queued = async () => ((await get("eventQueue")) as { window_title: string; idempotency_key: string }[] | undefined) ?? [];
    const stored = async (user: { id: string }) =>
      (await db().query("SELECT window_title, session_id, idempotency_key FROM public.activity_events WHERE user_id=$1", [user.id])).rows as { window_title: string; session_id: string; idempotency_key: string }[];
    const signOut = async () => {
      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${EXT_ID}/popup.html`);
      await popup.locator("#btn-sign-out").click();
      await expect.poll(() => get("authToken")).toBe("");
      await popup.close();
    };

    await store({ serverUrl: E2E.appUrl });
    await connect(tokenA);
    await shiftFound(a);
    await store({ serverUrl: "http://127.0.0.1:9" }); // the connection to TrackMe is lost
    const tab = await context.newPage();
    await tab.goto(`${visit}/Alpha-private`);
    await tab.bringToFront();
    await expect.poll(async () => (await queued()).some((e) => e.window_title.includes("Alpha-private"))).toBe(true);
    await signOut();
    const left = (await queued()).map((e) => e.idempotency_key);
    expect(left.length).toBeGreaterThan(0);
    // A page still open is on the next person's screen and is theirs to record: leave it.
    await tab.goto("about:blank");

    await store({ serverUrl: E2E.appUrl }); // back online, someone else connects
    await connect(tokenB);
    await shiftFound(b);
    await tab.goto(`${visit}/Beta-work`);
    await expect.poll(async () => (await stored(b)).some((r) => r.window_title.includes("Beta-work")), { timeout: 30_000 }).toBe(true);
    const ofB = await stored(b);
    expect(ofB.filter((r) => left.includes(r.idempotency_key))).toEqual([]);
    expect(JSON.stringify(ofB)).not.toContain("Alpha-private");
    expect(ofB.every((r) => r.session_id === shifts[b.id])).toBe(true);
    expect(JSON.stringify(await stored(a))).not.toMatch(/Alpha-private|Beta-work/);

    await tab.goto("about:blank");
    await signOut();
    await connect(tokenA);
    await expect.poll(async () => (await stored(a)).some((r) => r.window_title.includes("Alpha-private")), { timeout: 45_000 }).toBe(true);
    await expect.poll(async () => (await stored(a)).filter((r) => left.includes(r.idempotency_key)).length).toBe(left.length);
    expect((await stored(a)).every((r) => r.session_id === shifts[a.id])).toBe(true);
    expect(JSON.stringify(await stored(a))).not.toContain("Beta-work");
    expect(JSON.stringify(await stored(b))).not.toContain("Alpha-private");
  } finally {
    await context.close();
    site.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
