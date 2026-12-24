import type { Page } from "@playwright/test";
import { test, expect, db, createOrg, createUser, login } from "./helpers";

/** The next save reaches the server and is stored, but its answer never arrives. */
async function loseNextAnswer(page: Page, path: string) {
  let lost = false;
  await page.route((url) => url.pathname === path, async (route) => {
    if (lost || route.request().method() !== "POST") return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort();
  });
}

test("manual time: a lost answer never adds the time twice, and equal entries can still be added on purpose", async ({ page }) => {
  const org = await createOrg();
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  const stranger = await createUser({ role: "member", approved: true, orgId: org.id });
  const entries = async () =>
    (await db().query("SELECT duration_seconds d, description n FROM public.time_entries WHERE user_id=$1 ORDER BY created_at", [member.id])).rows;
  await login(page, member);
  await expect(page).toHaveURL(/\/member$/);
  await page.goto("/member/history");
  const dialog = page.getByRole("dialog");
  const fill = async (hours: string) => {
    await page.getByRole("button", { name: "Log time" }).click();
    await dialog.getByLabel("Duration (Hours)").fill(hours);
    await dialog.getByLabel("Description").fill("Paper work");
  };
  const save = dialog.getByRole("button", { name: "Save entry" });

  await fill("1");
  await loseNextAnswer(page, "/member/history");
  await save.click();
  await expect(dialog.getByText(/could not reach the server/i)).toBeVisible();
  expect(await entries()).toHaveLength(1); // stored, but the person can't know
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(await entries()).toEqual([{ d: 3600, n: "Paper work" }]);

  // The same again, on purpose.
  await fill("1");
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(await entries()).toHaveLength(2);

  // Changed after a lost answer: told, not stored, and the next save is a new entry.
  await fill("2");
  await loseNextAnswer(page, "/member/history");
  await save.click();
  await expect(dialog.getByText(/could not reach the server/i)).toBeVisible();
  await dialog.getByLabel("Duration (Hours)").fill("3");
  await save.click();
  await expect(dialog.getByText(/earlier entry was already saved/i)).toBeVisible();
  expect((await entries()).map((e) => e.d)).toEqual([3600, 3600, 7200]);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect((await entries()).map((e) => e.d)).toEqual([3600, 3600, 7200, 10800]);

  // An id that is someone else's entry, under the real row security.
  const { rows: [theirs] } = await db().query(
    "INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds,description) VALUES ($1,$2,'manual','pending',now() - interval '1 hour',now(),3600,'Paper work') RETURNING id",
    [org.id, stranger.id],
  );
  await page.evaluate((id) => { Object.assign(crypto, { randomUUID: () => id }); }, theirs.id);
  await fill("1");
  await save.click();
  await expect(dialog.getByText(/could not save your time/i)).toBeVisible();
  expect(await entries()).toHaveLength(4);
});

test("daily report: a lost answer never adds the report twice, and it can still be replaced", async ({ page }) => {
  const org = await createOrg();
  const manager = await createUser({ role: "manager", orgId: org.id });
  const reports = async () =>
    (await db().query("SELECT file_name, file_url FROM public.daily_reports WHERE organization_id=$1 ORDER BY created_at", [org.id])).rows.map(
      (r) => `${r.file_name}:${Buffer.from(r.file_url.split(",")[1], "base64")}`,
    );
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager$/);
  await page.goto("/manager/analytics?tab=daily");
  const upload = page.getByRole("button", { name: /^(Upload|Replace) report$/ });
  // A file chosen before the page's scripts run goes unnoticed, so choose until the button reacts.
  const choose = (content: string) =>
    expect(async () => {
      await page.locator("#reportFile").setInputFiles({ name: "day.csv", mimeType: "text/csv", buffer: Buffer.from(content) });
      await expect(upload).toBeEnabled({ timeout: 1000 });
    }).toPass();
  const lost = async () => {
    await loseNextAnswer(page, "/manager/analytics");
    await upload.click();
    await expect(page.getByText(/could not reach the server/i)).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
  };

  await choose("one");
  await lost();
  expect(await reports()).toEqual(["day.csv:one"]);
  await upload.click();
  await expect(page.getByText("Daily report uploaded.")).toBeVisible();
  expect(await reports()).toEqual(["day.csv:one"]);

  // A replacement whose answer is lost, then another file: told first, stored when asked again.
  await choose("two");
  await lost();
  await choose("three");
  await upload.click();
  await expect(page.getByText(/earlier file, day\.csv, was already saved/i)).toBeVisible();
  expect(await reports()).toEqual(["day.csv:one", "day.csv:two"]);
  await page.getByRole("button", { name: "Close" }).click();
  await upload.click();
  await expect.poll(reports).toEqual(["day.csv:one", "day.csv:two", "day.csv:three"]);
});
