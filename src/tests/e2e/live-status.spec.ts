import { test, expect, createOrg, createUser, db, login } from "./helpers";

/** Live team status on the manager dashboard, with real shifts and activity rows. */

async function shift(orgId: string, userId: string, status: "active" | "paused" = "active") {
  await db().query(
    "INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,$3,now() - interval '10 minutes')",
    [orgId, userId, status],
  );
}
async function tick(orgId: string, userId: string, secondsAgo: number, type: string, app: string, title: string, url?: string) {
  await db().query(
    `INSERT INTO public.activity_events (organization_id,user_id,event_type,app_name,window_title,payload,recorded_at,idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb, now() - ($7 || ' seconds')::interval, gen_random_uuid())`,
    [orgId, userId, type, app, title, JSON.stringify(url ? { url, domain: new URL(url).host } : {}), String(secondsAgo)],
  );
}

test("manager sees Working, Idle, On Break, Offline and Off Shift, with titles and no page addresses", async ({ page }) => {
  const org = await createOrg({ name: "Live E2E" });
  const other = await createOrg({ name: "Other E2E" });
  const manager = await createUser({ role: "manager", orgId: org.id });
  const mk = (name: string, o = org) => createUser({ role: "member", approved: true, orgId: o.id, name });
  const [work, idle, brk, silent, away, stranger] = await Promise.all([
    mk("Wanda Working"), mk("Ivan Idle"), mk("Brenda Break"), mk("Sam Silent"), mk("Olga Off"), mk("Eve Elsewhere", other),
  ]);
  await shift(org.id, work.id); await tick(org.id, work.id, 5, "active_tick", "GitHub", "Pull request 42", "https://secret.example/path?token=abc");
  await shift(org.id, idle.id); await tick(org.id, idle.id, 5, "idle_tick", "Docs", "Quarterly plan");
  await shift(org.id, brk.id, "paused"); await tick(org.id, brk.id, 5, "active_tick", "Slack", "Chat");
  await shift(org.id, silent.id); await tick(org.id, silent.id, 400, "active_tick", "Figma", "Old design");
  await shift(other.id, stranger.id); await tick(other.id, stranger.id, 5, "active_tick", "Netflix", "Show");
  void away;

  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager");
  const row = (name: string) => page.locator("li", { hasText: name });
  await expect(row("Wanda Working")).toContainText("Working");
  await expect(row("Wanda Working")).toContainText("GitHub");
  await expect(row("Wanda Working")).toContainText("Pull request 42");
  await expect(row("Ivan Idle")).toContainText("Idle");
  await expect(row("Ivan Idle")).toContainText("Quarterly plan");
  await expect(row("Brenda Break")).toContainText("On Break");
  await expect(row("Brenda Break")).not.toContainText("Slack");
  await expect(row("Sam Silent")).toContainText("Offline");
  await expect(row("Sam Silent")).toContainText("Last seen");
  await expect(row("Sam Silent")).not.toContainText("Figma");
  await expect(row("Olga Off")).toContainText("Off Shift");
  await expect(page.getByText("Eve Elsewhere")).toHaveCount(0);
  const html = await page.content();
  expect(html).not.toContain("secret.example");
  expect(html).not.toContain("token=abc");

  // A newer tick for the silent member appears after the page refreshes itself.
  await tick(org.id, silent.id, 1, "active_tick", "Figma", "New design");
  await expect(row("Sam Silent")).toContainText("Working", { timeout: 45_000 });
  await expect(row("Sam Silent")).toContainText("New design");
});
