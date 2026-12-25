import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "@playwright/test";
import { createOrg, createUser, db, expect, login, test, tokenFor } from "./helpers";
import { E2E } from "./keys";
import { vaultGet, vaultSet, type Vaulted } from "./vault";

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
    await worker.evaluate(vaultSet, { serverUrl: E2E.appUrl });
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
    const held = await worker.evaluate(vaultGet, ["authToken", "refreshToken"]);
    for (const token of Object.values(held)) expect(token).toMatch(/^tmx1\./);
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
    const oldToken = (await worker.evaluate(vaultGet, ["authToken"])).authToken as string;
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

    // Disconnect while TrackMe cannot be reached: the popup says so, and the server keeps its record.
    const devices = async () =>
      Number((await db().query("SELECT count(*) FROM public.extension_pairing_codes WHERE user_id=$1 AND used_at = expires_at", [first.id])).rows[0].count);
    expect(await devices()).toBe(1);
    await worker.evaluate(vaultSet, { serverUrl: "http://127.0.0.1:9" });
    const popup = await context.newPage();
    await popup.goto(new URL("/popup.html", worker.url()).href);
    await popup.locator("#btn-sign-out").click();
    await expect(popup.getByText("it was not told")).toBeVisible({ timeout: 15_000 });
    await popup.close();
    await worker.evaluate(vaultSet, { serverUrl: E2E.appUrl });
    expect(await devices()).toBe(1);

    // Still no reconnecting by itself, through sign-out and sign-in: the browser destroyed its key.
    const agree = page.getByRole("button", { name: "Agree and turn on tracking" });
    await page.bringToFront();
    await page.reload();
    await expect(agree).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Sign out" }).click();
    await login(page, first);
    await expect(agree).toBeVisible({ timeout: 30_000 });
    expect((await stored()).authToken).toBeFalsy();

    // Reconnecting is the person's own click.
    await agree.click();
    await connectedAs(first.id);
    await expect.poll(devices).toBe(2);

    // Reinstall: everything in the browser is gone, the account agreed long ago. Still a click.
    await worker.evaluate(async (url) => {
      await chrome.storage.local.clear();
      await new Promise<void>((resolve) => {
        const open = indexedDB.open("trackme-vault");
        open.onsuccess = () => {
          const tx = open.result.transaction("kv", "readwrite");
          tx.objectStore("kv").clear();
          tx.oncomplete = () => resolve();
        };
      });
      await (self as unknown as Vaulted).TrackMeSync.createVault().set({ serverUrl: url });
    }, E2E.appUrl);
    await page.reload();
    await expect(agree).toBeVisible({ timeout: 30_000 });
    expect((await stored()).authToken).toBeFalsy();
    await agree.click();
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
    await worker.evaluate(vaultSet, { serverUrl: E2E.appUrl });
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
