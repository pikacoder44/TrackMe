import { createRequire } from "module";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { buildManifest, buildPackage } from "../../scripts/build-extension.mjs";

const require = createRequire(import.meta.url);
const { describeMonitoring } = require("../../extension/sync-engine.js") as {
  describeMonitoring: (s: Record<string, unknown>) => { text: string; detail: string; state: string };
};

const source = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../../extension/manifest.json"), "utf8"),
);

describe("extension manifest", () => {
  it("source is MV3 with a service worker and no MV2 background keys", () => {
    expect(source.manifest_version).toBe(3);
    expect(source.background).toEqual({ service_worker: "background.js" });
  });

  it("builds a Chrome manifest with only service_worker and a Firefox one with only scripts", () => {
    expect(buildManifest(source, "chrome").background).toEqual({ service_worker: "background.js" });
    expect(buildManifest(source, "firefox").background).toEqual({
      scripts: ["sync-engine.js", "background.js"],
    });
  });

  it("asks for the identity permission, pins the Chrome id, and drops the key for Firefox", () => {
    expect(source.permissions).toContain("identity");
    expect(buildManifest(source, "chrome").key).toBe(source.key);
    expect(buildManifest(source, "firefox").key).toBeUndefined();
  });

  it("packaged zips contain the right manifest and every file the worker loads", async () => {
    for (const [target, name] of [["chrome", "trackme-extension.zip"], ["firefox", "trackme-extension-firefox.zip"]]) {
      const file = (await buildPackage(target)) as string;
      expect(path.basename(file)).toBe(name);
      const zip = await JSZip.loadAsync(fs.readFileSync(file));
      const manifest = JSON.parse(await zip.file("extension/manifest.json")!.async("string"));
      expect(manifest.manifest_version).toBe(3);
      if (target === "chrome") expect(Object.keys(manifest.background)).toEqual(["service_worker"]);
      else expect(Object.keys(manifest.background)).toEqual(["scripts"]);
      for (const f of ["background.js", "bridge.js", "sync-engine.js", "popup.html", "popup.js"]) {
        expect(zip.file(`extension/${f}`), f).not.toBeNull();
      }
    }
  });

  it("Chrome Web Store zip has manifest.json at the root, only production files and no development keys", async () => {
    const file = (await buildPackage("store")) as string;
    expect(path.basename(file)).toBe(`trackme-chrome-web-store-${source.version}.zip`);
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    expect(Object.keys(zip.files).sort()).toEqual([
      "background.js", "bridge.js", "icons/icon128.png", "icons/icon16.png", "icons/icon48.png",
      "manifest.json", "popup.css", "popup.html", "popup.js", "sync-engine.js",
    ]);
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    expect(manifest).toMatchObject({ version: source.version, permissions: source.permissions, minimum_chrome_version: "120" });
    expect(manifest.host_permissions).toEqual(["<all_urls>"]);
    expect(manifest.content_scripts[0].matches).toEqual(["https://track-me-wine.vercel.app/*"]);
    expect(manifest.key).toBeUndefined();
    expect(manifest.browser_specific_settings).toBeUndefined();
  });

  it("release files for GitHub are the public downloads, under versioned names", async () => {
    for (const target of ["chrome", "firefox"]) {
      const released = (await buildPackage(target, { release: true })) as string;
      expect(path.relative(path.join(__dirname, "../.."), released)).toBe(
        path.join("release", `github-v${source.version}`, `trackme-${target}-${source.version}.zip`),
      );
      const bytes = fs.readFileSync(released);
      expect(bytes.equals(fs.readFileSync((await buildPackage(target)) as string)), target).toBe(true);
      const zip = await JSZip.loadAsync(bytes);
      const manifest = JSON.parse(await zip.file("extension/manifest.json")!.async("string"));
      expect(manifest.key).toBe(target === "chrome" ? source.key : undefined);
    }
  });

  it("building again later gives the same bytes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const target of ["chrome", "firefox", "store"]) {
        vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
        const first = fs.readFileSync((await buildPackage(target)) as string);
        vi.setSystemTime(new Date("2031-06-15T12:34:56Z"));
        const second = fs.readFileSync((await buildPackage(target)) as string);
        expect(second.equals(first), target).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("background.js loads sync-engine.js with importScripts for the service worker", () => {
    const bg = fs.readFileSync(path.join(__dirname, "../../extension/background.js"), "utf8");
    expect(bg).toMatch(/importScripts\("sync-engine\.js"\)/);
  });
});

describe("monitoring status (shown next to, never instead of, the shift)", () => {
  const base = { signedIn: true, approvalStatus: "approved", queueLength: 0, online: true, now: 100_000 };

  it("does not claim monitoring when signed out, unapproved or off shift", () => {
    expect(describeMonitoring({ ...base, signedIn: false })).toMatchObject({ text: "Off", detail: "Connect your account" });
    expect(describeMonitoring({ ...base, approvalStatus: "pending" })).toMatchObject({ text: "Off", detail: "Waiting for approval" });
    const off = describeMonitoring({ ...base, sessionStatus: "offline" });
    expect(off).toMatchObject({ text: "Off", detail: "No active shift", state: "idle" });
  });

  it("says monitoring is active, with the last captured activity, during a shift", () => {
    const v = describeMonitoring({ ...base, sessionStatus: "active", lastSyncStatus: "success", lastCaptureTime: 85_000 });
    expect(v).toEqual({ text: "Active", detail: "Last activity 15s ago \u00b7 all synced", state: "ok" });
  });

  it("flags a shift where nothing has been captured yet", () => {
    expect(describeMonitoring({ ...base, sessionStatus: "active" }).detail).toContain("Waiting for first activity");
  });

  it("reports break, syncing, offline, retrying and sign-in problems", () => {
    expect(describeMonitoring({ ...base, sessionStatus: "paused" })).toMatchObject({ text: "Paused", detail: "On break" });
    const active = { ...base, sessionStatus: "active", lastCaptureTime: 99_000 };
    expect(describeMonitoring({ ...active, queueLength: 3, lastSyncStatus: "syncing" }).text).toBe("Active, syncing\u2026");
    expect(describeMonitoring({ ...active, queueLength: 3, lastSyncStatus: "offline" })).toMatchObject({ text: "Active, offline", detail: "3 waiting to send" });
    expect(describeMonitoring({ ...active, online: false }).text).toBe("Active, offline");
    expect(describeMonitoring({ ...active, queueLength: 2, lastSyncStatus: "error" }).text).toBe("Active, retrying");
    expect(describeMonitoring({ ...active, queueLength: 2, lastSyncStatus: "queued", lastSyncError: "401 Unauthorized" }).text).toBe("Sign in again");
  });
});
