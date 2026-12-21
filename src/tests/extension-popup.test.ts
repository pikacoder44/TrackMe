// @vitest-environment jsdom
import { createRequire } from "module";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const dir = path.join(__dirname, "../../extension");
const html = fs.readFileSync(path.join(dir, "popup.html"), "utf8");
const popupSource = fs.readFileSync(path.join(dir, "popup.js"), "utf8");

const store: Record<string, unknown> = {};
const fetchMock = vi.fn();

function loadPopup() {
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1].replace(
    /<script[\s\S]*?<\/script>/g,
    "",
  );
  const g = globalThis as Record<string, unknown>;
  g.TrackMeSync = require(path.join(dir, "sync-engine.js"));
  g.fetch = fetchMock;
  g.chrome = {
    storage: {
      local: {
        get: (keys: string[], cb: (v: Record<string, unknown>) => void) =>
          cb(Object.fromEntries(keys.map((k) => [k, store[k]]))),
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
      },
      onChanged: { addListener: () => {} },
    },
    runtime: { sendMessage: () => {}, lastError: undefined },
  };
  // Run as a classic script, like <script src="popup.js">; throws if it breaks.
  (0, eval)(popupSource);
}

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  fetchMock.mockReset();
});

describe("extension popup", () => {
  it("loads without errors and every click/submit handler it registers exists", () => {
    expect(() => loadPopup()).not.toThrow();
    for (const [, handler] of popupSource.matchAll(
      /addEventListener\(\s*"(?:click|submit)",\s*([A-Za-z_]\w*)\s*\)/g,
    )) {
      expect(popupSource, handler).toMatch(new RegExp(`function ${handler}\\b`));
    }
  });

  it("finishes initialising (past the settings buttons) so account state loads", async () => {
    loadPopup();
    await flush();
    // Signed out: the connect screen is shown rather than a blank popup.
    expect(el("view-auth").classList.contains("hidden")).toBe(false);
  });

  it("Save stores the server address, trims a trailing slash and closes settings", async () => {
    loadPopup();
    el("btn-toggle-settings").click();
    expect(el("settings-panel").classList.contains("hidden")).toBe(false);
    el<HTMLInputElement>("input-server-url").value = "https://example.test/ ";
    el("btn-save-settings").click();
    await flush();
    expect(store.serverUrl).toBe("https://example.test");
    expect(el("settings-panel").classList.contains("hidden")).toBe(true);
  });

  it("Save with an empty field falls back to the default server", async () => {
    loadPopup();
    el<HTMLInputElement>("input-server-url").value = "";
    el("btn-save-settings").click();
    await flush();
    expect(store.serverUrl).toBe("https://track-me-wine.vercel.app");
  });

  it("Test Connection calls the server's status endpoint and reports the result", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ authenticated: false }) });
    loadPopup();
    el<HTMLInputElement>("input-server-url").value = "https://example.test/";
    el("btn-test-connection").click();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test/api/v1/auth/status",
      expect.objectContaining({ method: "GET" }),
    );
    expect(el("alert-message").textContent).toContain("Connected to https://example.test");
    expect((el("btn-test-connection") as HTMLButtonElement).disabled).toBe(false);
  });

  it("Test Connection shows a plain message when the server cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    loadPopup();
    el("btn-test-connection").click();
    await flush();
    expect(el("alert-message").textContent).toBe("Could not reach the server. Check the address.");
  });

  it("the connect form exchanges the pairing code instead of reloading the popup", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "Code expired" }) });
    loadPopup();
    el<HTMLInputElement>("pair-code").value = "ABC123";
    el("form-login").dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/extension/pair/exchange"),
      expect.objectContaining({ method: "POST" }),
    );
  });
});
