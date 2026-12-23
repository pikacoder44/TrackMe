import { createOrg, createUser, db, expect, login, test } from "./helpers";
import { E2E } from "./keys";

/** Manager tools on recorded work: corrections, removal, reports, daily report history and the four sections. */

async function finished(orgId: string, userId: string, hoursAgo: number, hours: number) {
  const { rows } = await db().query(
    `WITH s AS (INSERT INTO public.work_sessions (organization_id,user_id,status,started_at,ended_at)
       VALUES ($1,$2,'completed',now() - $3::int * interval '1 hour', now() - ($3::int - $4::int) * interval '1 hour') RETURNING *)
     INSERT INTO public.time_entries (organization_id,user_id,session_id,entry_type,approval_status,started_at,ended_at,duration_seconds)
     SELECT organization_id,user_id,id,'automatic','pending',started_at,ended_at,$4::int*3600 FROM s RETURNING id`,
    [orgId, userId, hoursAgo, hours],
  );
  return rows[0].id as string;
}

test("corrects, takes out and ends work with reasons, removes a member, and keeps all of it", async ({ page }) => {
  test.setTimeout(120_000);
  const org = await createOrg({ name: "Records E2E" });
  const manager = await createUser({ role: "manager", orgId: org.id, name: "Mia Manager" });
  const member = await createUser({ role: "member", approved: true, orgId: org.id, name: "Cora Correct" });
  const wrong = await finished(org.id, member.id, 60, 8);
  await finished(org.id, member.id, 40, 2);
  await db().query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'active',now() - interval '20 hours')", [org.id, member.id]);

  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager");
  await page.getByRole("link", { name: /Cora Correct: unusually long shift/ }).click();
  await expect(page).toHaveURL(new RegExp(`/manager/members/${member.id}#records`));
  const records = page.locator("#records");

  // End the forgotten shift. Without a reason nothing happens.
  await records.getByRole("button", { name: "End shift" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("no");
  await dialog.getByRole("button", { name: "End shift" }).click();
  await expect(dialog.getByText("Add a short reason.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Forgot to clock out");
  await dialog.getByRole("button", { name: "End shift" }).click();
  await expect(records.getByText("Ended by a manager")).toBeVisible();
  await expect(records.getByText("Reason: Forgot to clock out")).toBeVisible();

  // Correct 8 h to 7 h 30.
  await records.getByRole("listitem").filter({ hasText: "8h 0m" }).getByRole("button", { name: /^Correct/ }).click();
  await dialog.getByLabel("Hours").fill("7");
  await dialog.getByLabel("Minutes").fill("30");
  await dialog.getByLabel("Reason").fill("Left early");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(records.getByText("Changed hours from 8h 0m to 7h 30m")).toBeVisible();
  await expect(records.getByText(/Mia Manager, .*Reason: Left early/)).toBeVisible();
  const { rows } = await db().query("SELECT duration_seconds d, ended_at - started_at AS span FROM public.time_entries WHERE id=$1", [wrong]);
  expect(rows[0].d).toBe(27000);
  expect(rows[0].span).toMatchObject({ hours: 8 }); // recorded times never change

  // Take the 2 h entry out.
  await records.getByRole("listitem").filter({ hasText: /2h 0m/ }).getByRole("button", { name: /^Don't count/ }).click();
  await dialog.getByLabel("Reason").fill("Duplicate entry");
  await dialog.getByRole("button", { name: "Don't count it" }).click();
  await expect(records.getByText("Not counted")).toBeVisible();

  // A date filter that contains nothing.
  await records.getByLabel("From").fill("2020-01-01");
  await records.getByLabel("To").fill("2020-01-02");
  await records.getByRole("button", { name: "Apply" }).click();
  await expect(records.getByText("No work in these dates")).toBeVisible();

  // Remove from the team page. The history survives and is still readable.
  const before = (await db().query("SELECT (SELECT count(*)::int FROM public.time_entries WHERE user_id=$1) t, (SELECT count(*)::int FROM public.work_sessions WHERE user_id=$1) s", [member.id])).rows[0];
  await page.goto("/manager/members");
  await page.getByLabel("Search members").fill("cora");
  await page.getByRole("button", { name: "Remove Cora Correct from the team" }).click();
  await dialog.getByLabel("Reason").fill("Left the company");
  await dialog.getByRole("button", { name: "Remove member" }).click();
  await expect(page.getByText("Cora Correct was removed from the team.")).toBeVisible();
  await expect(page.locator("#roster").getByText("Cora Correct")).toHaveCount(0);
  const after = (await db().query("SELECT (SELECT count(*)::int FROM public.time_entries WHERE user_id=$1) t, (SELECT count(*)::int FROM public.work_sessions WHERE user_id=$1) s, (SELECT count(*)::int FROM public.organization_members WHERE user_id=$1) m, (SELECT count(*)::int FROM public.profiles WHERE id=$1) p", [member.id])).rows[0];
  expect(after).toEqual({ ...before, m: 0, p: 1 });
  await page.goto(`/manager/members/${member.id}`);
  await expect(page.getByRole("heading", { name: "Cora Correct" })).toBeVisible();
  await expect(page.getByText("Reason: Left the company")).toBeVisible();
  await page.goto("/manager/analytics");
  await expect(page.getByRole("link", { name: "Cora Correct (left)" })).toBeVisible();
});

test("today's hours leave breaks out", async ({ page }) => {
  const org = await createOrg();
  const manager = await createUser({ role: "manager", orgId: org.id });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  // A zone where it is about midday now, so the shift is never split by midnight.
  const offset = 12 - new Date().getUTCHours();
  const zone = offset === 0 ? "UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
  await db().query("INSERT INTO public.shift_schedules (organization_id,enabled,timezone) VALUES ($1,false,$2)", [org.id, zone]);
  const { rows } = await db().query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,'active',now() - interval '2 hours') RETURNING id", [org.id, member.id]);
  for (const [type, ago] of [["break_start", 90], ["break_end", 45]] as const) {
    await db().query("INSERT INTO public.activity_events (organization_id,user_id,session_id,event_type,recorded_at) VALUES ($1,$2,$3,$4,now() - $5::int * interval '1 minute')", [org.id, member.id, rows[0].id, type, ago]);
  }
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager");
  await expect(page.getByText("Hours today:")).toContainText(/1h 1[56]m/);
});

test("reports: tabs, member filter, app usage, and past daily reports that stay inside the team", async ({ page }) => {
  test.setTimeout(120_000);
  const org = await createOrg({ name: "Reports E2E" });
  const manager = await createUser({ role: "manager", orgId: org.id, name: "Rita Reporter" });
  const stranger = await createUser({ role: "manager", orgId: (await createOrg()).id });
  const ann = await createUser({ role: "member", approved: true, orgId: org.id, name: "Ann Alpha" });
  const bob = await createUser({ role: "member", approved: true, orgId: org.id, name: "Bob Beta" });
  await finished(org.id, ann.id, 30, 3);
  await finished(org.id, bob.id, 30, 2);
  await db().query("INSERT INTO public.activity_events (organization_id,user_id,event_type,app_name,window_title,recorded_at,idempotency_key) SELECT $1,$2,'active_tick','GitHub','t',now() - i * interval '1 minute',gen_random_uuid() FROM generate_series(1,8) i", [org.id, ann.id]);
  await db().query("INSERT INTO public.daily_reports (organization_id,manager_id,file_name,file_url,report_date,created_at) VALUES ($1,$2,'old.txt',$3,current_date - 5, now() - interval '5 days')", [org.id, manager.id, `data:text/plain;base64,${Buffer.from("five days ago").toString("base64")}`]);

  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager/analytics");
  await expect(page.getByTestId("total-hours")).toHaveText("5.0");
  await page.getByLabel("Member", { exact: true }).selectOption({ label: "Ann Alpha" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("total-hours")).toHaveText("3.0");
  await page.getByRole("link", { name: "Weekly" }).click();
  await expect(page.getByRole("link", { name: "Weekly" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("total-hours")).toHaveText("3.0");
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Export finished entries/ }).click()]);
  const text = await (await import("node:fs/promises")).readFile(await csv.path(), "utf8");
  expect(text).toContain("Ann Alpha");
  expect(text).not.toContain("Bob Beta");

  await page.getByRole("link", { name: "App usage" }).click();
  await expect(page.getByRole("cell", { name: "GitHub" })).toBeVisible();
  await expect(page.getByText("00:02:00")).toBeVisible();

  await page.getByRole("link", { name: "Daily reports" }).click();
  await expect(page.getByText(/old\.txt\. Sent by Rita Reporter/)).toBeVisible();
  await page.locator("#reportFile").setInputFiles({ name: "today.txt.csv", mimeType: "text/csv", buffer: Buffer.from("a,b") });
  await page.getByRole("button", { name: "Upload report" }).click();
  await expect(page.getByText(/today\.txt\.csv\. Sent by Rita Reporter/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Open old.txt" }).click()]);
  expect(download.suggestedFilename()).toBe("old.txt");

  const { rows } = await db().query("SELECT id FROM public.daily_reports WHERE file_name='old.txt' AND organization_id=$1", [org.id]);
  for (const who of [stranger, ann]) {
    await page.context().clearCookies();
    await login(page, who);
    await expect(page).toHaveURL(/\/(manager|member)/);
    expect((await page.request.get(`/api/v1/manager/reports/${rows[0].id}`)).status()).toBe(404);
  }
});

test("four sections, and every older address still leads somewhere useful", async ({ page }) => {
  const org = await createOrg();
  const manager = await createUser({ role: "manager", orgId: org.id });
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link")).toHaveText(["Overview", "Team", "Reports", "Settings"]);
  for (const [address, heading] of [
    ["/manager#approvals", "Overview"], ["/manager#report", "Overview"], ["/manager/members", "Team"],
    ["/manager/analytics?range=7&show=approved", "Reports"], ["/manager/settings#invites", "Settings"],
  ]) {
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
  await page.getByRole("link", { name: "Team page" }).click();
  await expect(page.locator("#invites").getByText("Invite by email")).toBeVisible();
  // Signed-out callers get nothing from the new route.
  await page.context().clearCookies();
  expect((await page.request.get(`${E2E.appUrl}/api/v1/manager/reports/${org.id}`)).status()).toBe(401);
});
