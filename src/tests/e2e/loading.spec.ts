import type { Page } from "@playwright/test";
import { test, expect, db, createOrg, createUser, login } from "./helpers";

/** Holds a table, so whatever reads it waits until `release` is called. */
async function hold(table: string) {
  const client = await db().connect();
  await client.query(`BEGIN; LOCK TABLE public.${table} IN ACCESS EXCLUSIVE MODE`);
  return async () => {
    await client.query("COMMIT");
    client.release();
  };
}

/** Every alert and submit button state the person could have seen, however briefly. */
async function record(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __seen: seen });
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('[role="alert"]')) if (el.textContent) seen.push(`alert: ${el.textContent}`);
      const button = document.querySelector<HTMLButtonElement>('form button[type="submit"]');
      const state = button && `${button.textContent} ${button.disabled ? "off" : "on"}`;
      if (state && seen.at(-1) !== state) seen.push(state);
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  return () => page.evaluate(() => (window as unknown as { __seen: string[] }).__seen);
}

test("signing in stays in progress until a slow dashboard is there, without an error or a second chance to submit", async ({ page }) => {
  const org = await createOrg();
  const user = await createUser({ role: "member", approved: true, orgId: org.id });
  const seen = await record(page);
  // The member's layout reads this after the password was accepted.
  const release = await hold("team_invitations");
  try {
    await login(page, user);
    const busy = page.getByRole("button", { name: "Signing in..." });
    await expect(busy).toBeDisabled();
    await expect(busy).toHaveAttribute("aria-busy", "true");
    // The session exists: only the dashboard is still missing.
    await expect.poll(async () => (await page.context().cookies()).some((c) => c.name.includes("auth-token"))).toBe(true);
    await expect(busy).toBeDisabled();
  } finally {
    await release();
  }
  await expect(page).toHaveURL(/\/member$/);
  await expect(page.getByRole("button", { name: "Clock In" })).toBeEnabled();
  const states = await seen();
  expect(states.filter((s) => s.startsWith("alert"))).toEqual([]);
  expect(states.slice(states.indexOf("Signing in... off"))).not.toContain("Sign in on");
});

test("filters and paging show progress on the control that was used, and it ends", async ({ page }) => {
  const org = await createOrg();
  const manager = await createUser({ role: "manager", orgId: org.id });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto(`/manager/members/${member.id}`);
  const records = page.locator("#records");
  let release = await hold("time_entries");
  try {
    await records.getByLabel("From").fill("2026-01-01");
    await records.getByLabel("To").fill("2026-01-05");
    await records.getByRole("button", { name: "Apply" }).click();
    await expect(records.getByRole("button", { name: "Applying..." })).toBeDisabled();
  } finally {
    await release();
  }
  await expect(page).toHaveURL(/from=2026-01-01&to=2026-01-05/);
  await expect(records.getByRole("button", { name: "Apply" })).toBeEnabled();

  release = await hold("time_entries");
  try {
    await records.getByRole("link", { name: "7 days" }).click();
    await expect(records.getByRole("link", { name: "7 days" }).getByText("Loading")).toBeAttached();
  } finally {
    await release();
  }
  await expect(page).toHaveURL(/range=7/);
  await expect(records.getByText("Loading")).toHaveCount(0);
});

test("a manager of two teams sees the switch in progress, then the other team", async ({ page }) => {
  const [first, second] = [await createOrg({ name: "Alpha" }), await createOrg({ name: "Beta" })];
  const manager = await createUser({ role: "manager", orgId: first.id });
  await db().query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')", [second.id, manager.id]);
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  const team = page.getByRole("combobox", { name: "Team" });
  await expect(team).toBeVisible();
  const other = (await team.inputValue()) === first.id ? second : first;
  const release = await hold("daily_reports");
  try {
    await team.selectOption(other.id);
    await expect(page.getByText("Loading team")).toBeAttached();
    await expect(team).toHaveValue(other.id);
  } finally {
    await release();
  }
  await expect(page.getByText("Loading team")).toHaveCount(0);
  await expect(team).toHaveValue(other.id);
});

test("a dropped connection while saving settings keeps the page and lets the person try again", async ({ page }) => {
  const org = await createOrg();
  const manager = await createUser({ role: "manager", orgId: org.id });
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);
  await page.goto("/manager/settings");
  await page.route("**/manager/settings", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  const save = page.getByRole("button", { name: "Save schedule" });
  await save.click();
  await expect(page.getByText(/could not reach the server/i)).toBeVisible();
  await page.unroute("**/manager/settings");
  await save.click();
  await expect(page.getByText("Shift schedule saved.")).toBeVisible();
});
