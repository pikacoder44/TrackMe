import { createOrg, createUser, db, expect, login, test, tokenFor } from "./helpers";
import { E2E } from "./keys";

/** Employee detail page, with activity that arrives through the real sync route (the production path). */

const iso = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString();

async function clockIn(token: string) {
  const res = await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}",
  });
  expect(res.ok).toBe(true);
  const body = await res.json();
  return (body.sessionId ?? body.session?.sessionId ?? body.state?.sessionId) as string;
}
async function sync(token: string, sessionId: string, ticks: [number, string, string, string][]) {
  const events = ticks.map(([ago, type, app, title]) => ({
    idempotency_key: crypto.randomUUID(), event_type: type, timestamp: iso(ago), is_active: type === "active_tick",
    app_name: app, window_title: title, payload: { domain: "example.com", url: "https://example.com/p?token=SECRET", reason: "e2e" },
  }));
  const res = await fetch(`${E2E.appUrl}/api/v1/events/sync`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId, events }),
  });
  expect(res.status).toBe(200);
}

test("current tab first, history newest first, for ticks synced out of order; nothing when stale", async ({ page }) => {
  const org = await createOrg({ requireApproval: false });
  const manager = await createUser({ role: "manager", orgId: org.id });
  const live = await createUser({ role: "member", approved: true, orgId: org.id, name: "Live Lena" });
  const stale = await createUser({ role: "member", approved: true, orgId: org.id, name: "Stale Sam" });
  const lt = await tokenFor(live), st = await tokenFor(stale);
  const ls = await clockIn(lt), ss = await clockIn(st);
  // The shift began an hour ago, so every tick below belongs to it.
  await db().query("UPDATE public.work_sessions SET started_at = now() - interval '1 hour' WHERE id = ANY($1)", [[ls, ss]]);
  // Newest batch first, older batch afterwards (an offline queue flushing late).
  await sync(lt, ls, [[10, "active_tick", "GitHub", "Pull request 42"], [40, "active_tick", "Notion", "Sprint notes"]]);
  await sync(lt, ls, [[300, "active_tick", "Slack", "Team chat"], [90, "idle_tick", "Gmail", "Inbox"]]);
  await sync(st, ss, [[600, "active_tick", "Figma", "Old design"], [700, "active_tick", "Slack", "Older chat"]]);

  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);

  const apps = () => page.getByLabel("Time by app table").locator("tbody tr").evaluateAll((rows) => rows.map((r) => r.querySelector("td")!.textContent!.replace(/(Live|Idle)$/, "").trim()));
  await page.goto(`/manager/members/${live.id}`);
  await expect(page.getByTestId("activity-card")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Recent activity" })).toHaveCount(0);
  await expect(page.getByText("Earlier activity")).toHaveCount(0);
  await expect(page.getByTestId("current-tab")).toHaveCount(0);
  // newest tick per app; ticks arrived out of order, one batch late
  expect(await apps()).toEqual(["GitHub", "Notion", "Gmail", "Slack"]);
  await expect(page.locator('tr[data-current="true"]')).toHaveCount(1);
  await expect(page.locator('tr[data-current="true"]')).toContainText("GitHub");
  expect(await page.content()).not.toMatch(/SECRET|example\.com\/p/);

  await page.goto(`/manager/members/${stale.id}`);
  await expect(page.locator('tr[data-current="true"]')).toHaveCount(0);
  expect(await apps()).toEqual(["Figma", "Slack"]);

  // New activity arrives: the highlight and the order follow on the page's own refresh.
  await page.goto(`/manager/members/${live.id}`);
  await sync(lt, ls, [[1, "active_tick", "Linear", "Ticket 7"]]);
  await expect(page.locator('tr[data-current="true"]')).toContainText("Linear", { timeout: 45_000 });
  expect(await apps()).toEqual(["Linear", "GitHub", "Notion", "Gmail", "Slack"]);
});
