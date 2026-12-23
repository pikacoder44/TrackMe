import AxeBuilder from "@axe-core/playwright";
import { createOrg, createUser, db, expect, login, test } from "./helpers";

/** The Current activity card in every status, light and dark, desktop and phone. */
test("current activity is readable, centred and complete in every status, theme and size", async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const org = await createOrg();
  const manager = await createUser({ role: "manager", orgId: org.id });
  const people: [string, string | null, [string, number] | null][] = [
    ["Working", "active", ["active_tick", 5]],
    ["Idle", "active", ["idle_tick", 5]],
    ["On Break", "paused", ["active_tick", 5]],
    ["Offline", "active", ["active_tick", 900]],
    ["Off Shift", null, null],
  ];
  const ids = new Map<string, string>();
  for (const [status, shift] of people) {
    const { id } = await createUser({ role: "member", approved: true, orgId: org.id, name: `Test ${status}` });
    ids.set(status, id);
    if (shift) await db().query("INSERT INTO public.work_sessions (organization_id,user_id,status,started_at) VALUES ($1,$2,$3::public.session_status,now() - interval '40 minutes')", [org.id, id, shift]);
  }
  await login(page, manager);
  await expect(page).toHaveURL(/\/manager/);

  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => localStorage.setItem("theme", t), theme);
    for (const [size, width] of [["desktop", 1280], ["phone", 375]] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const [status, , tick] of people) {
        const id = ids.get(status)!;
        if (tick) await db().query("INSERT INTO public.activity_events (organization_id,user_id,event_type,app_name,window_title,recorded_at,idempotency_key) VALUES ($1,$2,$3,'GitHub','Secret title',now() - $4::int * interval '1 second',gen_random_uuid())", [org.id, id, tick[0], tick[1]]);
        await page.goto(`/manager/members/${id}`);
        const where = `${status} ${theme} ${size}`;
        const label = page.getByTestId("current-status");
        await expect(label, where).toHaveText(status);
        expect(await page.evaluate(() => document.documentElement.classList.contains("dark")), where).toBe(theme === "dark");
        const card = label.locator("..");
        const fit = await label.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const text = range.getBoundingClientRect();
          const box = el.parentElement!.getBoundingClientRect();
          return { inside: text.left >= box.left && text.right <= box.right, offCentre: Math.abs((text.left + text.right) / 2 - (box.left + box.right) / 2), page: document.documentElement.scrollWidth <= innerWidth };
        });
        expect(fit.inside, where).toBe(true);
        expect(fit.offCentre, where).toBeLessThan(2);
        expect(fit.page, where).toBe(true);
        await expect(card.getByText(/^Last seen /), where).toHaveCount(status === "Offline" ? 1 : 0);
        if (["Offline", "On Break", "Off Shift"].includes(status)) await expect(card, where).not.toContainText(/GitHub|Secret title/);
        const axe = await new AxeBuilder({ page }).include("section[aria-label='Member summary']").withRules(["color-contrast"]).analyze();
        expect(axe.violations.map((v) => `${where}: ${v.nodes.map((n) => n.any[0]?.message).join(" | ")}`)).toEqual([]);
        await page.locator("section[aria-label='Member summary']").screenshot({ path: info.outputPath(`${where.replaceAll(" ", "-")}.png`) });
      }
    }
  }
});
