import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import JSZip from "jszip";
import { createOrg, createUser, expect, login, test } from "./helpers";
import { E2E } from "./keys";

const { version } = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../extension/manifest.json"), "utf8"));
const BROWSERS = [
  { name: "Chrome", file: "trackme-extension.zip", address: "chrome://extensions", background: "service_worker", button: "Load unpacked" },
  { name: "Firefox", file: "trackme-extension-firefox.zip", address: "about:debugging#/runtime/this-firefox", background: "scripts", button: "Load Temporary Add-on" },
  { name: "Brave", file: "trackme-extension.zip", address: "brave://extensions", background: "service_worker", button: "Load unpacked" },
];
const FIREFOX_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";

async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
}

for (const path of ["/extension", "/install"]) {
  test(`${path}: each browser gets its own working download and seven steps`, async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: E2E.appUrl });
    await page.goto(path);
    for (const browser of BROWSERS) {
      await page.getByRole("tab", { name: browser.name }).click();
      const panel = page.getByRole("tabpanel", { name: browser.name });
      await expect(panel).toContainText(`Version ${version}`);
      await expect(panel.getByRole("listitem")).toHaveCount(7);
      await expect(panel).toContainText(browser.button);

      const started = page.waitForEvent("download");
      await panel.getByRole("link", { name: `Download for ${browser.name}` }).click();
      const download = await started;
      expect(download.suggestedFilename()).toBe(browser.file);
      const zip = await JSZip.loadAsync(fs.readFileSync(await download.path()));
      const manifest = JSON.parse(await zip.file("extension/manifest.json")!.async("string"));
      expect(manifest.version).toBe(version); // the version on the page is the one in the file
      expect(Object.keys(manifest.background)).toEqual([browser.background]);

      await panel.getByRole("button", { name: `Copy ${browser.address}` }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(browser.address);
    }
  });
}

test("the visitor's own browser is chosen first, and only Firefox warns about restarts", async ({ page, browser }) => {
  await page.goto("/extension");
  await expect(page.getByRole("tab", { name: "Chrome" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).not.toContainText("forgets TrackMe");
  const context = await browser.newContext({ baseURL: E2E.appUrl, userAgent: FIREFOX_UA });
  const firefox = await context.newPage();
  await firefox.goto("/extension");
  await expect(firefox.getByRole("tab", { name: "Firefox" })).toHaveAttribute("aria-selected", "true");
  // By name: the panel being animated out is still there for a moment.
  await expect(firefox.getByRole("tabpanel", { name: /^Firefox/ })).toContainText("repeat steps 3 to 6");
  await context.close();
});

for (const [name, size] of Object.entries({ desktop: { width: 1280, height: 900 }, tablet: { width: 820, height: 1100 }, mobile: { width: 360, height: 740 } })) {
  test(`${name}: fits the screen and has no serious accessibility problems`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize(size);
    for (const path of ["/extension", "/install"]) {
      await page.goto(path);
      for (const { name: tab } of BROWSERS) {
        await page.getByRole("tab", { name: tab }).click();
        const width = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(width, `${path} ${tab}`).toBeLessThanOrEqual(1);
        await shot(page, `${name}${path.replace("/", "-")}-${tab}`);
      }
      for (const summary of await page.locator("summary").all()) await summary.click();
      for (const theme of ["light", "dark"]) {
        await page.evaluate((t) => document.documentElement.classList.toggle("dark", t === "dark"), theme);
        await shot(page, `${name}${path.replace("/", "-")}-open-${theme}`);
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        expect(serious.map((v) => `${path} ${theme} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
      }
    }
  });
}

test("a signed-in member can still get a connection code on the page", async ({ page }) => {
  const org = await createOrg({ requireApproval: false });
  await login(page, await createUser({ role: "member", approved: true, orgId: org.id }));
  await page.waitForURL(/\/member/);
  await page.goto("/extension");
  await shot(page, "desktop-signed-in");
  await page.getByRole("button", { name: "Agree and get code" }).click();
  await expect(page.getByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)).toBeVisible();
});
