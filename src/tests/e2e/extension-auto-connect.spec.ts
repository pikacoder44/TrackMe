import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "@playwright/test";
import { createOrg, createUser, db, expect, login, test, tokenFor } from "./helpers";
import { E2E } from "./keys";

/** The extension connects itself from the signed-in website. Real extension, real local Auth. */
test("sign in on the website: the extension connects, follows clock in and out, and leaves on sign out", async () => {
  test.setTimeout(150_000);
  const org = await createOrg({ requireApproval: false });
  const first = await createUser({ role: "member", approved: true, orgId: org.id });
  const second = await createUser({ role: "member", approved: true, orgId: org.id });
  const site = http.createServer((_q, res) => res.end("<title>Quarterly Plan</title>"));
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-auto-"));
  const dir = path.resolve(__dirname, "../../../extension");
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    baseURL: E2E.appUrl,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  try {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 20_000 });
    await worker.evaluate((url) => chrome.storage.local.set({ serverUrl: url }), E2E.appUrl);
    const stored = () => worker.evaluate(() => chrome.storage.local.get(["authToken", "approvalStatus", "sessionStatus", "userProfile"]));
    const connectedAs = (id: string) =>
      expect.poll(async () => (await stored()).userProfile, { timeout: 30_000 }).toMatchObject({ id });
    const ticks = async (id: string) =>
      Number((await db().query("SELECT count(*) FROM public.activity_events WHERE user_id=$1", [id])).rows[0].count);

    // First time: one agreement on the website, no button in the extension.
    const page = await context.newPage();
    await login(page, first);
    await page.getByRole("button", { name: "Agree and turn on tracking" }).click();
    await expect(page.getByText("Browser extension: Connected")).toBeVisible({ timeout: 30_000 });
    await connectedAs(first.id);
    expect(await ticks(first.id)).toBe(0); // signed in is not clocked in

    await page.getByRole("button", { name: /^clock in$/i }).first().click();
    await expect.poll(async () => (await stored()).sessionStatus, { timeout: 15_000 }).toBe("active");
    const work = await context.newPage();
    await work.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
    await expect.poll(() => ticks(first.id), { timeout: 45_000 }).toBeGreaterThan(0);

    await page.bringToFront();
    await page.reload();
    await expect(page.getByText("Browser extension: Connected")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /^clock out$/i }).first().click();
    await page.locator("dialog, [role=dialog], [role=alertdialog]").getByRole("button", { name: "Clock Out" }).click();
    await expect.poll(async () => (await stored()).sessionStatus, { timeout: 15_000 }).toBe("offline");
    // Clocked out: the extension captures nothing more, and nothing dated after the shift is stored.
    const captured = () => worker.evaluate(async () => (await chrome.storage.local.get("lastCaptureTime")).lastCaptureTime ?? null);
    const atClockOut = await captured();
    await work.reload();
    await work.waitForTimeout(5_000);
    expect(await captured()).toBe(atClockOut);
    const late = await db().query(
      "SELECT count(*) FROM public.activity_events e JOIN public.work_sessions w ON w.id=e.session_id WHERE e.user_id=$1 AND e.recorded_at > w.ended_at",
      [first.id],
    );
    expect(Number(late.rows[0].count)).toBe(0);

    // Sign out ends the extension's session, on the server too.
    const oldToken = (await stored()).authToken as string;
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect.poll(async () => (await stored()).authToken, { timeout: 30_000 }).toBe("");
    const status = await fetch(`${E2E.appUrl}/api/v1/auth/status`, { headers: { Authorization: `Bearer ${oldToken}` } });
    expect(await status.json()).toMatchObject({ authenticated: false });

    // Another employee signs in on the same browser: their own agreement, their own session.
    await login(page, second);
    await page.getByRole("button", { name: "Agree and turn on tracking" }).click();
    await connectedAs(second.id);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect.poll(async () => (await stored()).authToken, { timeout: 30_000 }).toBe("");

    // Later sign-ins need no click at all.
    await login(page, first);
    await connectedAs(first.id);

    // Disconnect in the popup stays off until the person reconnects.
    const popup = await context.newPage();
    await popup.goto(new URL("/popup.html", worker.url()).href);
    await popup.locator("#btn-sign-out").click();
    await popup.close();
    await page.bringToFront();
    await page.reload();
    await expect(page.getByText("Disconnected in the extension")).toBeVisible({ timeout: 30_000 });
    expect((await stored()).authToken).toBe("");
    // A reinstall forgets everything in the browser. The agreement was withdrawn, so nothing connects.
    const consented = async () =>
      (await db().query("SELECT raw_app_meta_data->>'tracking_consent_at' AS at FROM auth.users WHERE id=$1", [first.id])).rows[0].at;
    await expect.poll(consented).toBeNull();
    const kept = await worker.evaluate(() => chrome.storage.local.get(null));
    await worker.evaluate(async (url) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ serverUrl: url });
    }, E2E.appUrl);
    await page.reload();
    await expect(page.getByRole("button", { name: "Agree and turn on tracking" })).toBeVisible({ timeout: 30_000 });
    expect((await stored()).authToken).toBeFalsy();

    // Back as before the reinstall: Disconnect holds through sign out and sign in.
    await worker.evaluate((items) => chrome.storage.local.set(items), kept);
    await page.getByRole("button", { name: "Sign out" }).click();
    await login(page, first);
    await expect(page.getByText("Disconnected in the extension")).toBeVisible({ timeout: 30_000 });
    expect((await stored()).authToken).toBeFalsy();

    // Another account on the same browser does not undo it.
    await page.getByRole("button", { name: "Sign out" }).click();
    await login(page, second);
    await connectedAs(second.id);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect.poll(async () => (await stored()).authToken, { timeout: 30_000 }).toBe("");
    await login(page, first);
    await expect(page.getByText("Disconnected in the extension")).toBeVisible({ timeout: 30_000 });
    expect((await stored()).authToken).toBeFalsy();
    expect(await consented()).toBeNull();

    // Reconnecting is the person's own act, and asks again.
    await page.getByRole("button", { name: "Reconnect" }).click();
    await page.getByRole("button", { name: "Agree and turn on tracking" }).click();
    await connectedAs(first.id);
  } finally {
    await context.close();
    site.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

test("installed after sign-in: the open tab connects without a reload, and survives a browser restart", async () => {
  test.setTimeout(120_000);
  const org = await createOrg({ requireApproval: false });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-late-"));
  const folder = path.resolve(__dirname, "../../../extension");
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      baseURL: E2E.appUrl,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"],
    });
  const load = async (context: Awaited<ReturnType<typeof launch>>) => {
    const started = context.waitForEvent("serviceworker", { timeout: 20_000 });
    const devtools = await context.browser()!.newBrowserCDPSession();
    await devtools.send("Extensions.loadUnpacked" as never, { path: folder } as never);
    return started;
  };
  let context = await launch();
  try {
    const page = await context.newPage();
    await login(page, member);
    await page.waitForURL(/\/member/);
    await expect(page.getByText("Browser extension: Not available")).toBeVisible();

    let worker = await load(context);
    await worker.evaluate((url) => chrome.storage.local.set({ serverUrl: url }), E2E.appUrl);
    // Coming back to the tab is enough: the bridge was added to it on install.
    await expect
      .poll(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        return page.getByRole("button", { name: "Agree and turn on tracking" }).isVisible();
      }, { timeout: 30_000 })
      .toBe(true);
    await page.getByRole("button", { name: "Agree and turn on tracking" }).click();
    await expect(page.getByText("Browser extension: Connected")).toBeVisible({ timeout: 30_000 });

    await context.close();
    context = await launch();
    worker = context.serviceWorkers()[0] ?? (await load(context));
    await expect
      .poll(() => worker.evaluate(() => chrome.storage.local.get(["approvalStatus", "userProfile"])), { timeout: 30_000 })
      .toMatchObject({ approvalStatus: "approved", userProfile: { id: member.id } });
    // A shift started elsewhere is picked up with no TrackMe page open.
    const clockIn = await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await tokenFor(member)}`, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(clockIn.ok).toBe(true);
    await expect
      .poll(() => worker.evaluate(async () => (await chrome.storage.local.get("sessionStatus")).sessionStatus), { timeout: 60_000 })
      .toBe("active");
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
