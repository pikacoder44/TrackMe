import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import JSZip from "jszip";
import { createOrg, createUser, db, expect, login, PASSWORD, test, tokenFor, type TestUser } from "./helpers";
import { E2E } from "./keys";
import { vaultSet } from "./vault";

/**
 * The zip files offered on /extension, in the real browsers, the way the page says to
 * install them. A browser that is not on this computer is skipped, not assumed.
 */
const FIREFOX = process.env.FIREFOX_BIN ?? "/usr/bin/firefox";
const CHROMIUM_BROWSERS = [
  { name: "Chrome", bin: process.env.CHROME_BIN ?? "/usr/bin/google-chrome-stable" },
  { name: "Brave", bin: process.env.BRAVE_BIN ?? "/usr/bin/brave" },
];

/** Extracts a public download and returns the folder people are told to select. */
async function extract(zipName: string, into: string) {
  const zip = await JSZip.loadAsync(fs.readFileSync(path.resolve(__dirname, "../../../public", zipName)));
  for (const file of Object.values(zip.files)) {
    const target = path.join(into, file.name);
    if (file.dir) fs.mkdirSync(target, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, await file.async("nodebuffer"));
    }
  }
  return path.join(into, "extension");
}

/** A site to visit, so that there is a title to record. */
async function startSite() {
  const site = http.createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<title>Quarterly Plan</title><body>hello</body>");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(site.address() as net.AddressInfo).port}/`, close: () => site.close() };
}

async function clockedInMember() {
  const org = await createOrg({ requireApproval: false });
  const member = await createUser({ role: "member", approved: true, orgId: org.id });
  const res = await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, {
    method: "POST", headers: { Authorization: `Bearer ${await tokenFor(member)}`, "Content-Type": "application/json" }, body: "{}",
  });
  expect(res.ok).toBe(true);
  return member;
}
const recorded = (member: TestUser) =>
  expect
    .poll(async () => (await db().query("SELECT DISTINCT window_title FROM public.activity_events WHERE user_id=$1", [member.id])).rows.map((r) => r.window_title), { timeout: 45_000 })
    .toContain("Quarterly Plan");

for (const { name, bin } of CHROMIUM_BROWSERS) {
  test(`${name}: the Chrome download loads, connects and records`, async () => {
    test.skip(!fs.existsSync(bin), `${name} is not installed here`);
    test.setTimeout(120_000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-br-"));
    const site = await startSite();
    const member = await clockedInMember();
    const folder = await extract("trackme-extension.zip", path.join(dir, "zip"));
    const context = await chromium.launchPersistentContext(path.join(dir, "profile"), {
      executablePath: bin,
      headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"],
    });
    try {
      // The same operation as the "Load unpacked" button. Chrome ignores --load-extension.
      const started = context.waitForEvent("serviceworker", { timeout: 20_000 });
      const devtools = await context.browser()!.newBrowserCDPSession();
      await devtools.send("Extensions.loadUnpacked" as never, { path: folder } as never);
      const worker = await started;
      await worker.evaluate(vaultSet, { serverUrl: E2E.appUrl });
      const popup = await context.newPage();
      await popup.goto(new URL("/popup.html", worker.url()).href);
      const opened = context.waitForEvent("page", { predicate: (p) => p.url().includes("/extension/authorize"), timeout: 30_000 });
      await popup.locator("#chk-agree").check();
      await popup.locator("#btn-browser-connect").click();
      const win = await opened;
      await win.getByRole("link", { name: "Sign in" }).click();
      await win.locator('input[name="username"]').fill(member.username);
      await win.locator('input[name="password"]').fill(PASSWORD);
      await win.getByRole("button", { name: /^sign in$/i }).click();
      await win.getByRole("button", { name: "Agree and connect" }).click();
      await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get("approvalStatus")).approvalStatus), { timeout: 30_000 }).toBe("approved");
      const page = await context.newPage();
      await page.goto(site.url);
      await recorded(member);
    } finally {
      await context.close();
      site.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

for (const { name, bin } of CHROMIUM_BROWSERS) {
  test(`${name}: signing in on the website connects the extension`, async () => {
    test.skip(!fs.existsSync(bin), `${name} is not installed here`);
    test.setTimeout(120_000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-br-"));
    const site = await startSite();
    const member = await clockedInMember();
    const folder = await extract("trackme-extension.zip", path.join(dir, "zip"));
    const context = await chromium.launchPersistentContext(path.join(dir, "profile"), {
      executablePath: bin,
      headless: true,
      baseURL: E2E.appUrl,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"],
    });
    try {
      const started = context.waitForEvent("serviceworker", { timeout: 20_000 });
      const devtools = await context.browser()!.newBrowserCDPSession();
      await devtools.send("Extensions.loadUnpacked" as never, { path: folder } as never);
      const worker = await started;
      await worker.evaluate(vaultSet, { serverUrl: E2E.appUrl });
      const page = await context.newPage();
      await login(page, member);
      await page.getByRole("button", { name: "Agree and turn on tracking" }).click({ timeout: 30_000 });
      await expect(page.getByText("Browser extension: Connected")).toBeVisible({ timeout: 30_000 });
      const work = await context.newPage();
      await work.goto(site.url);
      await recorded(member);
    } finally {
      await context.close();
      site.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

/** Just enough of Marionette, Firefox's own remote control: Playwright cannot load Firefox extensions. */
class Firefox {
  private buffer = Buffer.alloc(0);
  private waiting = new Map<number, (m: [number, number, { message: string } | null, unknown]) => void>();
  private id = 0;
  private constructor(private process: ChildProcess, private socket: net.Socket) {
    socket.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      for (;;) {
        const colon = this.buffer.indexOf(":");
        const length = Number(this.buffer.subarray(0, colon).toString());
        if (colon < 1 || this.buffer.length < colon + 1 + length) return;
        const message = JSON.parse(this.buffer.subarray(colon + 1, colon + 1 + length).toString());
        this.buffer = this.buffer.subarray(colon + 1 + length);
        if (Array.isArray(message)) this.waiting.get(message[1])?.(message as never);
      }
    });
  }
  static async start(profile: string, port: number) {
    const child = spawn(FIREFOX, ["--headless", "--marionette", "--no-remote", "--profile", profile], {
      stdio: "ignore",
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" }, // this test browser only
    });
    for (let i = 0; i < 100; i++) {
      const socket = await new Promise<net.Socket | null>((resolve) => {
        const s = net.connect(port, "127.0.0.1", () => resolve(s));
        s.on("error", () => resolve(null));
      });
      if (socket) {
        const firefox = new Firefox(child, socket);
        await firefox.send("WebDriver:NewSession", {});
        return firefox;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    child.kill();
    throw new Error("Firefox did not start");
  }
  async send<T = unknown>(command: string, params: object): Promise<T> {
    const id = ++this.id;
    const text = JSON.stringify([0, id, command, params]);
    const answer = new Promise<[number, number, { message: string } | null, unknown]>((r) => this.waiting.set(id, r));
    this.socket.write(`${Buffer.byteLength(text)}:${text}`);
    const late = setTimeout(() => this.waiting.get(id)?.([1, id, { message: "no answer from Firefox" }, null]), 30_000);
    const [, , error, result] = await answer;
    clearTimeout(late);
    if (error) throw new Error(`${command}: ${error.message}`);
    return result as T;
  }
  /** On an extension page: the server address lives in the extension's vault, not storage.local. */
  useServer = async (url: string) =>
    expect(await this.run("const page = window.wrappedJSObject || window; await page.TrackMeSync.createVault().set(page.JSON.parse(args[0])); return 'ok'", JSON.stringify({ serverUrl: url }))).toBe("ok");
  go = (url: string) => this.send("WebDriver:Navigate", { url });
  run = async <T>(script: string, ...args: unknown[]) =>
    (await this.send<{ value: T }>("WebDriver:ExecuteAsyncScript", {
      script: `const done = arguments[arguments.length - 1]; (async (...args) => { ${script} })(...arguments).then(done, (e) => done("ERROR " + e));`, args,
    })).value;
  private find = async (using: string, value: string) =>
    Object.values((await this.send<{ value: Record<string, string> }>("WebDriver:FindElement", { using, value })).value)[0];
  click = async (xpath: string) => this.send("WebDriver:ElementClick", { id: await this.find("xpath", xpath) });
  type = async (css: string, text: string) => this.send("WebDriver:ElementSendKeys", { id: await this.find("css selector", css), text });
  windows = () => this.send<string[]>("WebDriver:GetWindowHandles", {});
  focus = (handle: string) => this.send("WebDriver:SwitchToWindow", { handle });
  /** Opens an extension page in a new tab. Plain navigation to one is refused. */
  async openExtensionPage(url: string) {
    const before = await this.windows();
    await this.send("Marionette:SetContext", { value: "chrome" });
    await this.run("const { gBrowser } = Services.wm.getMostRecentWindow('navigator:browser'); gBrowser.selectedTab = gBrowser.addTrustedTab(args[0]);", url);
    await this.send("Marionette:SetContext", { value: "content" });
    await expect.poll(async () => (await this.windows()).length).toBe(before.length + 1);
    await this.focus((await this.windows()).find((w) => !before.includes(w))!);
    await expect.poll(() => this.run("return document.readyState + (typeof browser)")).toBe("completeobject");
  }
  async quit() {
    const gone = new Promise((r) => this.process.once("exit", r));
    await this.send("Marionette:Quit", { flags: ["eAttemptQuit"] }).catch(() => this.process.kill());
    await gone;
  }
}

test("Firefox: the Firefox download loads, connects and records, and is gone after a restart", async () => {
  test.skip(!fs.existsSync(FIREFOX), "Firefox is not installed here");
  test.setTimeout(180_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-ff-"));
  const profile = path.join(dir, "profile");
  const uuid = crypto.randomUUID();
  const probe = net.createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise((r) => probe.close(r));
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, "user.js"), [
    ["marionette.port", port],
    ["extensions.webextensions.uuids", JSON.stringify({ "trackme-extension@trackme.local": uuid })],
    ["browser.shell.checkDefaultBrowser", false],
    ["datareporting.policy.dataSubmissionEnabled", false],
  ].map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));
  const popup = `moz-extension://${uuid}/popup.html`;
  const site = await startSite();
  const member = await clockedInMember();
  const folder = await extract("trackme-extension-firefox.zip", path.join(dir, "zip"));
  let firefox = await Firefox.start(profile, port);
  const load = () => firefox.send("Addon:Install", { path: folder, temporary: true });
  try {
    await load();
    await firefox.openExtensionPage(popup);
    // Firefox may leave out what a manifest asks for; tracking needs these.
    expect((await firefox.run<{ permissions: string[] }>("return browser.permissions.getAll()")).permissions).toEqual(expect.arrayContaining(["tabs", "idle", "alarms", "identity"]));
    await firefox.useServer(E2E.appUrl);
    await firefox.openExtensionPage(popup);
    const before = await firefox.windows();
    await firefox.click("//*[@id='chk-agree']");
    await firefox.click("//*[@id='btn-browser-connect']");
    await expect.poll(async () => (await firefox.windows()).length, { timeout: 30_000 }).toBe(before.length + 1);
    const signIn = (await firefox.windows()).find((w) => !before.includes(w))!;
    await firefox.focus(signIn);
    await firefox.send("WebDriver:SetTimeouts", { implicit: 20_000 });
    await firefox.click("//a[normalize-space()='Sign in']");
    await firefox.type('input[name="username"]', member.username);
    await firefox.type('input[name="password"]', PASSWORD);
    await firefox.click("//button[normalize-space()='Sign in']");
    await firefox.click("//button[normalize-space()='Agree and connect']");
    await expect.poll(async () => (await firefox.windows()).length, { timeout: 30_000 }).toBe(before.length);
    await firefox.focus(before.at(-1)!);
    const status = () => firefox.run("return (await browser.storage.local.get('approvalStatus')).approvalStatus ?? null");
    await expect.poll(status, { timeout: 30_000 }).toBe("approved");
    await firefox.focus(before[0]);
    await firefox.go(site.url);
    await recorded(member);

    // The warning on the page: a temporary add-on does not survive a restart.
    await firefox.quit();
    firefox = await Firefox.start(profile, port);
    const installed = async () => {
      await firefox.send("Marionette:SetContext", { value: "chrome" });
      const found = await firefox.run("return !!WebExtensionPolicy.getByID('trackme-extension@trackme.local')");
      await firefox.send("Marionette:SetContext", { value: "content" });
      return found;
    };
    expect(await installed()).toBe(false);
    await load();
    expect(await installed()).toBe(true);
    await firefox.openExtensionPage(popup);
    expect(await status()).toBe("approved"); // still connected, as the page says
  } finally {
    await firefox.quit();
    site.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Firefox: signing in on the website connects the extension", async () => {
  test.skip(!fs.existsSync(FIREFOX), "Firefox is not installed here");
  test.setTimeout(180_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-ff-"));
  const profile = path.join(dir, "profile");
  const uuid = crypto.randomUUID();
  const probe = net.createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise((r) => probe.close(r));
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, "user.js"), [
    ["marionette.port", port],
    ["extensions.webextensions.uuids", JSON.stringify({ "trackme-extension@trackme.local": uuid })],
    ["browser.shell.checkDefaultBrowser", false],
    ["datareporting.policy.dataSubmissionEnabled", false],
  ].map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));
  const site = await startSite();
  const member = await clockedInMember();
  const folder = await extract("trackme-extension-firefox.zip", path.join(dir, "zip"));
  const firefox = await Firefox.start(profile, port);
  try {
    await firefox.send("Addon:Install", { path: folder, temporary: true });
    await firefox.openExtensionPage(`moz-extension://${uuid}/popup.html`);
    await firefox.useServer(E2E.appUrl);
    const [web] = await firefox.windows();
    await firefox.focus(web);
    await firefox.send("WebDriver:SetTimeouts", { implicit: 30_000 });
    await firefox.go(`${E2E.appUrl}/login`);
    await firefox.type('input[name="username"]', member.username);
    await firefox.type('input[name="password"]', PASSWORD);
    await firefox.click("//button[normalize-space()='Sign in']");
    await firefox.click("//button[normalize-space()='Agree and turn on tracking']");
    await firefox.click("//strong[normalize-space()='Connected']");

    // What a content script on this very tab can read. Firefox lets it open storage.local.
    await firefox.openExtensionPage(`moz-extension://${uuid}/popup.html`);
    const seen = await firefox.run<{ local: Record<string, unknown>; databases: string[]; secrets: Record<string, unknown> }>(
      `const page = window.wrappedJSObject || window;
       const secrets = await page.TrackMeSync.createVault().get(page.JSON.parse('["authToken","refreshToken","deviceKeys"]'));
       const [tab] = await browser.tabs.query({ url: args[0] + "/*" });
       const [{ result }] = await browser.scripting.executeScript({
         target: { tabId: tab.id },
         func: async () => ({
           local: await browser.storage.local.get(null),
           databases: (await indexedDB.databases()).map((d) => d.name),
         }),
       });
       return { ...result, secrets: JSON.parse(page.JSON.stringify(secrets)) };`,
      E2E.appUrl.replace(/:\d+$/, ""),
    );
    const readable = JSON.stringify(seen.local);
    for (const token of [seen.secrets.authToken, seen.secrets.refreshToken]) expect(token).toMatch(/^tmx1\./);
    const { authToken, refreshToken, deviceKeys } = seen.secrets as { authToken: string; refreshToken: string; deviceKeys: Record<string, string> };
    for (const secret of [authToken.split(".")[2], refreshToken, ...Object.values(deviceKeys)]) {
      expect(secret.length).toBeGreaterThan(8);
      expect(readable).not.toContain(secret);
    }
    expect(seen.databases).not.toContain("trackme-vault");
    await firefox.focus(web);
    await firefox.go(site.url);
    await recorded(member);
  } finally {
    await firefox.quit();
    site.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
