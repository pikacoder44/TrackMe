import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { createOrg, createUser, db, expect, login, test, tokenFor, type TestUser } from "./helpers";
import { E2E } from "./keys";

/** Scheduled shift ends, from the manager's settings to the member's screen and the extension. */

const hm = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString().slice(11, 16);
const MIN = 60_000;

/** A schedule for every day of the week that ends in `endsInMin` minutes, saved long ago. */
async function schedule(orgId: string, startsInMin: number, endsInMin: number) {
  await db().query("INSERT INTO public.shift_schedules (organization_id,enabled,timezone,updated_at) VALUES ($1,true,'UTC',now() - interval '30 days')", [orgId]);
  await db().query(
    `INSERT INTO public.shift_schedule_days (organization_id,weekday,start_time,end_time)
     SELECT $1, d, ((now() AT TIME ZONE 'UTC') + $2::int * interval '1 minute')::time(0), ((now() AT TIME ZONE 'UTC') + $3::int * interval '1 minute')::time(0)
     FROM generate_series(0,6) d`,
    [orgId, startsInMin, endsInMin],
  );
}
const openShift = (orgId: string, userId: string, minutesAgo: number) =>
  db().query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'active',now() - $3::int * interval '1 minute')", [orgId, userId, minutesAgo]);
/** Moves the shift and its schedule back in time, as if `minutes` had passed. */
const passTime = async (orgId: string, minutes: number) => {
  await db().query("UPDATE public.work_sessions SET started_at = started_at - $2::int * interval '1 minute' WHERE organization_id=$1", [orgId, minutes]);
  await db().query("UPDATE public.shift_schedule_days SET start_time = start_time - $2::int * interval '1 minute', end_time = end_time - $2::int * interval '1 minute' WHERE organization_id=$1", [orgId, minutes]);
};

async function teamOfTwo() {
  const org = await createOrg({ requireApproval: false });
  const manager = await createUser({ role: "manager", orgId: org.id, name: "Mia Manager" });
  const member = await createUser({ role: "member", approved: true, orgId: org.id, name: "Mark Member" });
  return { org, manager, member };
}

test("a manager sets the hours; they are saved, shown again, and other teams are untouched", async ({ page }) => {
  const { org, manager } = await teamOfTwo();
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager/settings#schedule");
  const panel = page.locator("#schedule");
  await expect(panel.getByText("Off", { exact: true }).first()).toBeVisible();
  await panel.getByLabel("Time zone").selectOption("Asia/Karachi");
  await panel.getByLabel("Use this schedule").check();
  await panel.getByLabel("Friday start").fill("22:00");
  await panel.getByLabel("Friday end").fill("06:00");
  await expect(panel.getByText("next day", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Shift schedule saved.")).toBeVisible();
  await page.reload();
  await expect(panel.getByText("Friday: 22:00 to 06:00 (next day)")).toBeVisible();
  // This stack has no pg_cron, so the page must admit the job is not running.
  await expect(panel.getByText(/Automatic clock-out isn't running/)).toBeVisible();
  const { rows } = await db().query("SELECT s.enabled, s.timezone, (SELECT count(*)::int FROM public.shift_schedule_days d WHERE d.organization_id=s.organization_id) n FROM public.shift_schedules s WHERE organization_id=$1", [org.id]);
  expect(rows).toEqual([{ enabled: true, timezone: "Asia/Karachi", n: 5 }]);
});

test("the member is told 5 minutes before, then clocked out with the time saved; extra time needs a manager", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { org, manager, member } = await teamOfTwo();
  await schedule(org.id, -120, 4);
  await openShift(org.id, member.id, 60);
  await login(page, member);
  await expect(page).toHaveURL(/\/member/);
  await expect(page.getByText(/Your shift ends in [345] minutes\./)).toBeVisible();
  await expect(page.getByText(/Shift ends /)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Clock Out" })).toBeVisible();
  await expect(page.getByText(/Your shift ends in/)).toHaveCount(0); // told once

  // The end passes. No Realtime here: focus makes the page ask the server.
  await passTime(org.id, 6);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Your shift has ended. Your working time has been saved.")).toBeVisible();
  await expect(page.getByText("Off Shift")).toBeVisible();
  const { rows } = await db().query("SELECT s.end_reason, count(t.*)::int n, max(t.duration_seconds) d FROM public.work_sessions s LEFT JOIN public.time_entries t ON t.session_id=s.id WHERE s.user_id=$1 GROUP BY 1", [member.id]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ end_reason: "schedule", n: 1 });
  expect(Math.abs(rows[0].d - 64 * 60)).toBeLessThan(120); // 60 min + 4 to the end, not the time of the check

  // Clocking in again is refused in plain words.
  await page.getByRole("button", { name: "Clock In" }).click();
  await expect(page.getByText(/Your team's shift isn't open right now/)).toBeVisible();

  // The member cannot give themselves extra time; the manager can, through the UI once a shift is open.
  const attempt = await fetch(`${E2E.apiUrl}/rest/v1/rpc/shift_extension_grant`, {
    method: "POST",
    headers: { apikey: E2E.anonKey, Authorization: `Bearer ${await tokenFor(member)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_org: org.id, p_user: member.id, p_ends_at: new Date(Date.now() + 60 * MIN).toISOString(), p_reason: "I want more" }),
  });
  expect(await attempt.json()).toMatchObject({ ok: false, code: "forbidden" });

  await db().query("DELETE FROM public.shift_schedule_days WHERE organization_id=$1", [org.id]);
  await db().query("INSERT INTO public.shift_schedule_days SELECT $1, d, $2::time, $3::time FROM generate_series(0,6) d", [org.id, hm(-60 * MIN), hm(30 * MIN)]);
  await page.getByRole("button", { name: "Clock In" }).click();
  await expect(page.getByRole("button", { name: "Clock Out" })).toBeVisible();

  const ctx = await browser.newContext({ baseURL: E2E.appUrl, extraHTTPHeaders: { "x-forwarded-for": "198.51.7.7" } });
  const mgrPage = await ctx.newPage();
  await login(mgrPage, manager);
  await expect(mgrPage).toHaveURL(/\/manager/);
  await mgrPage.goto(`/manager/members/${member.id}`);
  await mgrPage.getByRole("button", { name: "Add extra time" }).click();
  const dialog = mgrPage.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("Release night");
  await dialog.getByRole("button", { name: "Add extra time" }).click();
  await expect(mgrPage.getByText(/^Extra time until .*Release night$/)).toBeVisible();
  await expect(mgrPage.getByText("Reason: Release night")).toBeVisible();
  await mgrPage.getByRole("button", { name: "Cancel extra time" }).click();
  await mgrPage.getByRole("alertdialog").getByRole("button", { name: "Cancel extra time" }).click();
  await expect(mgrPage.getByText(/^Extra time until/)).toHaveCount(0);
  await ctx.close();
});

test("a day off needs a manager's approval; the approved shift ends by itself and counts once", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { org, manager, member } = await teamOfTwo();
  await schedule(org.id, -120, 120);
  // Keep one working day, three days from now.
  await db().query("DELETE FROM public.shift_schedule_days WHERE organization_id=$1 AND weekday <> (extract(dow FROM now() AT TIME ZONE 'UTC')::int + 3) % 7", [org.id]);
  await login(page, member);
  await expect(page).toHaveURL(/\/member/);
  await page.getByRole("button", { name: "Clock In" }).click();
  await expect(page.getByText("You have no shift planned today. Ask your manager to approve one.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clock In" })).toBeVisible();

  const ctx = await browser.newContext({ baseURL: E2E.appUrl, extraHTTPHeaders: { "x-forwarded-for": "198.51.7.8" } });
  const mgrPage = await ctx.newPage();
  await login(mgrPage, manager);
  await expect(mgrPage).toHaveURL(/\/manager/);
  await mgrPage.goto("/manager/members");
  const notice = mgrPage.getByRole("region", { name: "Browser extension 1.1.1" });
  await expect(notice.getByText(/new browser permission: notifications/)).toBeVisible();
  await expect(notice.getByText(/TrackMe can't see who has accepted/)).toBeVisible();
  await notice.scrollIntoViewIfNeeded();
  if (process.env.SHOTS) await notice.screenshot({ path: `${process.env.SHOTS}/notice.png` });

  await mgrPage.goto(`/manager/members/${member.id}`);
  await mgrPage.getByRole("button", { name: "Approve extra shift" }).click();
  const dialog = mgrPage.getByRole("dialog");
  if (process.env.SHOTS) await mgrPage.screenshot({ path: `${process.env.SHOTS}/dialog.png` });
  await dialog.getByLabel("Reason").fill("no");
  await dialog.getByRole("button", { name: "Approve shift" }).click();
  await expect(dialog.getByText("Add a short reason.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Stock count");
  await dialog.getByRole("button", { name: "Approve shift" }).click();
  await expect(mgrPage.getByText(/^Extra shift .*Stock count$/)).toBeVisible();
  await expect(mgrPage.getByText(/^Approved an extra shift from .* until /)).toBeVisible();
  await expect(mgrPage.getByText(/^Mia Manager, .*Reason: Stock count$/)).toBeVisible();
  if (process.env.SHOTS) {
    await mgrPage.locator("#records").screenshot({ path: `${process.env.SHOTS}/records.png` });
    await mgrPage.setViewportSize({ width: 390, height: 800 });
    await mgrPage.locator("#records").screenshot({ path: `${process.env.SHOTS}/records-phone.png` });
    await mgrPage.setViewportSize({ width: 1280, height: 800 });
  }

  await page.getByRole("button", { name: "Clock In" }).click();
  await expect(page.getByRole("button", { name: "Clock Out" })).toBeVisible();
  await expect(page.getByText(/Shift ends /)).toBeVisible();

  // Nine hours pass; the approved eight count.
  await db().query("UPDATE public.work_sessions SET started_at = started_at - interval '9 hours' WHERE user_id=$1", [member.id]);
  await db().query("UPDATE public.shift_extensions SET starts_at = starts_at - interval '9 hours', ends_at = ends_at - interval '9 hours', created_at = created_at - interval '10 hours' WHERE user_id=$1", [member.id]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Off Shift")).toBeVisible();
  const { rows } = await db().query("SELECT s.end_reason, t.duration_seconds d FROM public.work_sessions s JOIN public.time_entries t ON t.session_id=s.id WHERE s.user_id=$1", [member.id]);
  expect(rows).toHaveLength(1);
  expect(rows[0].end_reason).toBe("schedule");
  expect(Math.abs(rows[0].d - 8 * 3600)).toBeLessThan(180);
  await mgrPage.reload();
  await expect(mgrPage.getByText(/^(7h 5\d|8h 0)m counted\./)).toBeVisible();
  await expect(mgrPage.getByText(/^Extra shift /)).toHaveCount(0);
  await page.getByRole("button", { name: "Clock In" }).click();
  await expect(page.getByText(/You have no shift planned today/)).toBeVisible();
  await ctx.close();
});

test("a manager can't approve their own shift: the Team page says why and who can", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { org, manager } = await teamOfTwo();
  await schedule(org.id, -120, 120);
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager/members");
  const panel = page.getByRole("region", { name: "Your own shifts" });
  await expect(panel.getByText(/this team has no other manager who can\. Ask your admin to add a second manager/)).toBeVisible();
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/self-alone.png` });
  await page.goto(`/manager/members/${manager.id}`);
  await expect(page.locator("#records").getByText(/has no other manager/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve extra shift" })).toHaveCount(0);

  const second = await createUser({ role: "manager", orgId: org.id, name: "Cal Comanager" });
  await page.goto("/manager/members");
  await expect(panel.getByText("You can't approve your own extra shift or extra time. Ask Cal Comanager to do it on your page.")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Approve for Cal Comanager" })).toHaveAttribute("href", `/manager/members/${second.id}`);

  // The co-manager follows the same link the other way round, and can approve.
  const ctx = await browser.newContext({ baseURL: E2E.appUrl, extraHTTPHeaders: { "x-forwarded-for": "198.51.7.9" } });
  const other = await ctx.newPage();
  await login(other, second);
  await expect(other).toHaveURL(/\/manager/);
  await other.goto("/manager/members");
  await other.getByRole("link", { name: "Approve for Mia Manager" }).click();
  await expect(other.getByRole("button", { name: "Approve extra shift" })).toBeVisible();
  await expect(other.getByText(/You can't approve your own/)).toHaveCount(0);
  await ctx.close();
});

test("a manager clocks in, takes a break and clocks out on the overview, and it counts in reports", async ({ page }) => {
  test.setTimeout(120_000);
  const { org, manager } = await teamOfTwo();
  // A second team, chosen in the top bar: the shift must be recorded there, not in the first one.
  const second = await createOrg({ requireApproval: false });
  await db().query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [second.id, manager.id]);
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.context().addCookies([{ name: "trackme_team", value: second.id, url: E2E.appUrl }]);
  await page.goto("/manager");
  const mine = page.getByRole("region", { name: "Your attendance" });
  await expect(mine.getByText("Off Shift")).toBeVisible();
  await mine.getByRole("button", { name: "Clock In" }).click();
  await expect(mine.getByText("Working", { exact: true })).toBeVisible();
  await mine.getByRole("button", { name: "Take a Break" }).click();
  await expect(mine.getByText("On break", { exact: true }).first()).toBeVisible();
  await mine.getByRole("button", { name: "Resume work" }).click();
  await expect(mine.getByText("Working", { exact: true })).toBeVisible();
  const open = await db().query("SELECT organization_id FROM public.work_sessions WHERE user_id=$1", [manager.id]);
  expect(open.rows).toEqual([{ organization_id: second.id }]);
  await db().query("UPDATE public.work_sessions SET started_at = started_at - interval '40 minutes' WHERE user_id=$1", [manager.id]);

  // Switching teams while clocked in: the shift is still shown, and ends in its own team.
  await page.context().addCookies([{ name: "trackme_team", value: org.id, url: E2E.appUrl }]);
  await page.goto("/manager");
  await expect(mine.getByText(/Your open shift is in /)).toBeVisible();
  await mine.getByRole("button", { name: "Take a Break" }).click();
  await mine.getByRole("button", { name: "Resume work" }).click();
  await mine.getByRole("button", { name: "Clock Out" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Clock Out" }).click();
  await expect(mine.getByText("Off Shift")).toBeVisible();

  await page.context().addCookies([{ name: "trackme_team", value: second.id, url: E2E.appUrl }]);
  await page.goto("/manager");
  await expect(mine.getByText(/^(39|40)m today, 1 shift$/)).toBeVisible();
  if (process.env.SHOTS) await mine.screenshot({ path: `${process.env.SHOTS}/my-shift.png` });
  await page.goto("/manager/analytics");
  await expect(page.getByRole("link", { name: "Mia Manager" }).first()).toBeVisible();
  await expect(page.getByRole("combobox", { name: /Member/ }).getByRole("option", { name: "Mia Manager" })).toHaveCount(1);

  // Their own records: read only, and no way to remove themselves.
  await page.goto(`/manager/members/${manager.id}`);
  await expect(page.locator("#records").getByText("Recorded", { exact: true })).toBeVisible();
  await expect(page.getByText(/These are your own records/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Correct|Don't count|End shift|Remove)/ })).toHaveCount(0);
});

test("a manager's day off: refused until a co-manager approves a shift", async ({ page }) => {
  test.setTimeout(120_000);
  const { org, manager } = await teamOfTwo();
  const second = await createUser({ role: "manager", orgId: org.id, name: "Cal Comanager" });
  await schedule(org.id, -120, 120);
  await db().query("DELETE FROM public.shift_schedule_days WHERE organization_id=$1 AND weekday <> (extract(dow FROM now() AT TIME ZONE 'UTC')::int + 3) % 7", [org.id]);
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  const mine = page.getByRole("region", { name: "Your attendance" });
  await mine.getByRole("button", { name: "Clock In" }).click();
  await expect(mine.getByText("You have no shift planned today. Another manager has to approve one.")).toBeVisible();
  await expect(mine.getByText(/Ask Cal Comanager to do it/)).toBeVisible();
  await db().query("INSERT INTO public.shift_extensions (organization_id,user_id,starts_at,ends_at,reason,created_by,created_at) VALUES ($1,$2,now() - interval '1 hour',now() + interval '1 hour','Stock count',$3,now() - interval '2 hours')", [org.id, manager.id, second.id]);
  await mine.getByRole("button", { name: "Clock In" }).click();
  await expect(mine.getByRole("button", { name: "Clock Out" })).toBeVisible();
  await expect(mine.getByText(/Shift ends /)).toBeVisible();
});

const EXT_ID = "okgjcdhmldmbigdggphijoagcbmkdifb";
async function withExtension(member: TestUser, run: (worker: import("@playwright/test").Worker, context: import("@playwright/test").BrowserContext) => Promise<void>) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-notify-"));
  const dir = path.resolve(__dirname, "../../../extension");
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  try {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 20_000 });
    await worker.evaluate(
      ([url, authToken]) => chrome.storage.local.set({ serverUrl: url, authToken, approvalStatus: "approved", tokenExpiresAt: Math.floor(Date.now() / 1000) + 3000 }),
      [E2E.appUrl, await tokenFor(member)],
    );
    await run(worker, context);
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

test("the real extension notifies once before the end and once after it, and stops tracking", async () => {
  test.setTimeout(120_000);
  const { org, member } = await teamOfTwo();
  await schedule(org.id, -120, 4);
  await openShift(org.id, member.id, 60);
  await withExtension(member, async (worker, context) => {
    const tab = await context.newPage();
    await tab.goto("data:text/html,<title>Work</title>");
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${EXT_ID}/popup.html`);
    const reconcile = () => popup.evaluate(() => new Promise((r) => chrome.runtime.sendMessage({ type: "POPUP_OPENED" }, r)));
    const shown = () => worker.evaluate(() => new Promise<string[]>((r) => chrome.notifications.getAll((all) => r(Object.keys(all)))));
    const clear = () => worker.evaluate(async () => {
      const all = await new Promise<object>((r) => chrome.notifications.getAll(r));
      for (const id of Object.keys(all)) await new Promise((r) => chrome.notifications.clear(id, r));
    });

    await reconcile();
    await expect.poll(async () => (await shown()).filter((k) => k.endsWith(":soon")).length).toBe(1);
    await clear();
    await reconcile();
    expect(await shown()).toEqual([]); // not again

    await passTime(org.id, 6);
    await reconcile();
    await expect.poll(async () => (await shown()).filter((k) => k.endsWith(":ended")).length).toBe(1);
    expect(await worker.evaluate(() => chrome.storage.local.get("sessionStatus"))).toEqual({ sessionStatus: "offline" });
    await clear();
    await reconcile();
    expect(await shown()).toEqual([]);
  });
});

test("the real extension records a manager's activity in the team of their shift, not their first team", async ({ page }) => {
  test.setTimeout(120_000);
  const { org, manager } = await teamOfTwo();
  const second = await createOrg({ requireApproval: false });
  await db().query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [second.id, manager.id]);
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.context().addCookies([{ name: "trackme_team", value: second.id, url: E2E.appUrl }]);
  await page.goto("/manager");
  const mine = page.getByRole("region", { name: "Your attendance" });
  await mine.getByRole("button", { name: "Clock In" }).click();
  await expect(mine.getByText("Working", { exact: true })).toBeVisible();
  const [shift] = (await db().query("SELECT id, organization_id, status FROM public.work_sessions WHERE user_id=$1", [manager.id])).rows;
  expect(shift.organization_id).toBe(second.id);

  // The popup names the team that is being tracked, not the first one.
  const status = await fetch(`${E2E.appUrl}/api/v1/auth/status`, { headers: { authorization: `Bearer ${await tokenFor(manager)}` } });
  expect((await status.json()).organizationId).toBe(second.id);

  await withExtension(manager, async (worker, context) => {
    const tab = await context.newPage();
    await tab.route("https://docs.example.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Plan</title>" }));
    await tab.goto("https://docs.example.com/secret/path?token=SECRET");
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${EXT_ID}/popup.html`);
    const send = (type: string) => popup.evaluate((t) => new Promise((r) => chrome.runtime.sendMessage({ type: t }, r)), type);
    await send("POPUP_OPENED");
    await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get("sessionId")).sessionId)).toBe(shift.id);

    // The manager looks at the first team while still on shift: nothing moves.
    await page.context().addCookies([{ name: "trackme_team", value: org.id, url: E2E.appUrl }]);
    await page.goto("/manager");
    await tab.bringToFront();
    await expect.poll(async () => {
      await send("CAPTURE_TICK");
      await send("FLUSH_AND_RESET");
      return (await db().query("SELECT count(*)::int n FROM public.activity_events WHERE user_id=$1", [manager.id])).rows[0].n;
    }, { timeout: 30_000 }).toBeGreaterThan(0);
  });

  const stored = (await db().query("SELECT organization_id, session_id, payload::text AS payload, window_title FROM public.activity_events WHERE user_id=$1", [manager.id])).rows;
  expect([...new Set(stored.map((r) => r.organization_id))]).toEqual([second.id]);
  expect([...new Set(stored.map((r) => r.session_id))]).toEqual([shift.id]);
  expect(JSON.stringify(stored)).not.toMatch(/SECRET|secret\/path/);
  expect((await db().query("SELECT id, organization_id, status FROM public.work_sessions WHERE user_id=$1", [manager.id])).rows).toEqual([shift]);
});

test("longer hours wait for a second person: a co-manager or the super admin approves", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { org, manager } = await teamOfTwo();
  const co = await createUser({ role: "manager", orgId: org.id, name: "Cal Comanager" });
  const boss = await createUser({ role: "super_admin", name: "Sam Admin" });
  await schedule(org.id, -120, 120);
  const ends = async () => (await db().query("SELECT DISTINCT to_char(end_time,'HH24:MI') e, (SELECT enabled FROM public.shift_schedules WHERE organization_id=$1) enabled FROM public.shift_schedule_days WHERE organization_id=$1", [org.id])).rows;
  const before = await ends();
  const as = async (user: TestUser, ip: string) => {
    const context = await browser.newContext({ baseURL: E2E.appUrl, extraHTTPHeaders: { "x-forwarded-for": ip } });
    const p = await context.newPage();
    await login(p, user);
    await expect(p).toHaveURL(user === boss ? /\/admin/ : /\/manager/);
    return p;
  };

  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager/settings#schedule");
  await page.locator("#schedule").getByLabel("Use this schedule").uncheck();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Sent for approval. The current schedule stays until then.")).toBeVisible();
  const mine = page.getByRole("region", { name: "Schedule changes to approve" });
  await expect(mine.getByRole("button", { name: "Withdraw request" })).toBeVisible();
  await expect(mine.getByRole("button", { name: "Approve change" })).toHaveCount(0);
  expect(await ends()).toEqual(before);

  const other = await as(co, "198.51.7.21");
  await other.goto("/manager/settings");
  const theirs = other.getByRole("region", { name: "Schedule changes to approve" });
  await expect(theirs.getByText(/Mia Manager asked for this change/)).toBeVisible();
  await theirs.getByRole("button", { name: "Reject" }).click();
  await expect(other.getByText("Request rejected.")).toBeVisible();
  await expect(theirs).toHaveCount(0);

  await page.reload();
  await page.locator("#schedule").getByLabel("Use this schedule").uncheck();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(mine).toBeVisible();
  const admin = await as(boss, "198.51.7.22");
  // The database is shared by the whole run: find this team's request.
  const item = admin.getByRole("region", { name: "Schedule changes to approve" }).getByRole("listitem").filter({ hasText: `for ${(await db().query("SELECT name FROM public.organizations WHERE id=$1", [org.id])).rows[0].name}.` });
  await expect(item.getByText(/Mia Manager asked for this change/)).toBeVisible();
  await item.getByRole("button", { name: "Approve change" }).click();
  await expect(admin.getByText("New schedule is in use.")).toBeVisible();
  expect((await ends())[0].enabled).toBe(false);
  await Promise.all([other.context().close(), admin.context().close()]);
});
