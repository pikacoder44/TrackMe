// @vitest-environment jsdom
import { createRequire } from "module";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DISCLOSURE } from "@/components/install/activity-disclosure";

const require = createRequire(import.meta.url);
const dir = path.join(__dirname, "../../extension");
const html = fs.readFileSync(path.join(dir, "popup.html"), "utf8");
const popupSource = fs.readFileSync(path.join(dir, "popup.js"), "utf8");

const store: Record<string, unknown> = {};
const fetchMock = vi.fn();

type Send = (msg: { type: string }, cb: (res?: unknown) => void) => void;
let lastError: unknown;

function loadPopup(send: Send = () => {}) {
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
    runtime: {
      sendMessage: (msg: { type: string }, cb?: (res?: unknown) => void) => send(msg, cb ?? (() => {})),
      get lastError() {
        return lastError;
      },
    },
  };
  // Run as a classic script, like <script src="popup.js">; throws if it breaks.
  (0, eval)(popupSource);
}

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const agree = () => el("chk-agree").click();
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  fetchMock.mockReset();
  lastError = undefined;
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

  describe("the sign-in stays with the server that issued it", () => {
    const connect = async () => {
      Object.assign(store, { serverUrl: "https://home.test", authToken: "at", refreshToken: "rt" });
      fetchMock.mockResolvedValue({ ok: true, json: async () => ({ authenticated: false }) });
      loadPopup();
      await flush();
    };
    const type = (url: string, button: string) => {
      el<HTMLInputElement>("input-server-url").value = url;
      el(button).click();
      return flush();
    };
    const sentToken = () => fetchMock.mock.calls.at(-1)![1].headers.Authorization;

    it("Test Connection sends it only to that server", async () => {
      await connect();
      await type("https://other.test", "btn-test-connection");
      expect(sentToken()).toBeUndefined();
      await type("https://home.test/", "btn-test-connection");
      expect(sentToken()).toBe("Bearer at");
    });

    it("saving another server signs out; saving the same one does not", async () => {
      await connect();
      await type("https://home.test/", "btn-save-settings");
      expect(store).toMatchObject({ authToken: "at", refreshToken: "rt" });
      await type("https://other.test", "btn-save-settings");
      expect(store).toMatchObject({ authToken: "", refreshToken: "", serverUrl: "https://other.test" });
    });

    it.each(["http://other.test", "ftp://other.test", "not an address"])("refuses %s", async (url) => {
      await connect();
      await type(url, "btn-save-settings");
      expect(store.serverUrl).toBe("https://home.test");
      await type(url, "btn-test-connection");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it("the connect form exchanges the pairing code instead of reloading the popup", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "Code expired" }) });
    loadPopup();
    agree();
    el<HTMLInputElement>("pair-code").value = "ABC123";
    el("form-login").dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/extension/pair/exchange"),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("Connect to TrackMe asks the worker to run browser sign-in, and manual codes still work", async () => {
    const sent: Array<{ type: string }> = [];
    loadPopup((msg, cb) => {
      sent.push(msg);
      cb({ ok: false, reason: "denied" });
    });
    await flush();
    agree();
    el("btn-browser-connect").click();
    await flush();
    expect(sent.map((m) => m.type)).toContain("CONNECT_BROWSER");
    expect(el("alert-message").textContent).toBe("Connection cancelled.");
    expect(el("form-login")).toBeTruthy();
    expect(el("pair-code")).toBeTruthy();
  });

  describe("disclosure before connecting", () => {
    it("says the same as the website, and links the privacy policy", () => {
      loadPopup();
      const text = el("disclosure").textContent!.replace(/\s+/g, " ");
      for (const line of Object.values(DISCLOSURE).flat()) expect(text).toContain(line);
      expect(el("disclosure").querySelector('a[href$="/privacy"]')).not.toBeNull();
      expect(el("view-auth").contains(el("disclosure"))).toBe(true);
    });

    it("blocks both ways to connect until the box is ticked, even if the form is submitted directly", async () => {
      const sent: string[] = [];
      loadPopup((msg) => void sent.push(msg.type));
      const buttons = ["btn-browser-connect", "btn-do-login"].map((id) => el<HTMLButtonElement>(id));
      expect(buttons.every((b) => b.disabled)).toBe(true);
      el<HTMLInputElement>("pair-code").value = "ABC123";
      el("form-login").dispatchEvent(new Event("submit", { cancelable: true }));
      buttons[0].disabled = false;
      buttons[0].click();
      await flush();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(sent).not.toContain("CONNECT_BROWSER");
      agree();
      expect(buttons.some((b) => b.disabled)).toBe(false);
      agree();
      expect(buttons.every((b) => b.disabled)).toBe(true);
    });

    it("asks again after signing out", async () => {
      loadPopup();
      agree();
      Object.assign(store, { authToken: "at", refreshToken: "rt" });
      (0, eval)("loadState()");
      await flush();
      el("btn-sign-out").click();
      await flush();
      expect(el("view-auth").classList.contains("hidden")).toBe(false);
      expect(el<HTMLInputElement>("chk-agree").checked).toBe(false);
      expect(el<HTMLButtonElement>("btn-do-login").disabled).toBe(true);
    });
  });

  describe("stored connection (the popup never refreshes by itself)", () => {
    const connected = () =>
      Object.assign(store, {
        authToken: "at",
        refreshToken: "rt",
        userProfile: { id: "u", email: "a@b.c", fullName: "A B", role: "member" },
        approvalStatus: "approved",
        organizationName: "Team",
      });
    const asks = (handler: (cb: (res?: unknown) => void) => void) => {
      const sent: string[] = [];
      const send: Send = (msg, cb) => {
        sent.push(msg.type);
        if (msg.type === "CHECK_APPROVAL") handler(cb);
        else cb({});
      };
      return { sent, send };
    };

    it("shows the connection from storage, asks the worker to verify, and makes no network call itself", async () => {
      connected();
      const { sent, send } = asks((cb) => cb({ success: true, authenticated: true, approvalStatus: "approved" }));
      loadPopup(send);
      await flush();
      expect(el("view-authenticated").classList.contains("hidden")).toBe(false);
      expect(el("view-auth").classList.contains("hidden")).toBe(true);
      expect(sent).toContain("CHECK_APPROVAL");
      expect(fetchMock).not.toHaveBeenCalled(); // no refresh, no status call from the popup
    });

    it("a temporary failure keeps the connection and shows a warning, not the pairing screen", async () => {
      connected();
      const { send } = asks((cb) => cb({ success: false, error: "Could not reach the server." }));
      loadPopup(send);
      await flush();
      await flush();
      expect(el("view-auth").classList.contains("hidden")).toBe(true);
      expect(el("view-authenticated").classList.contains("hidden")).toBe(false);
      expect(el("alert-banner").className).toContain("warning");
      expect(el("alert-message").textContent).toContain("still connected");
      expect(store).toMatchObject({ authToken: "at", refreshToken: "rt" });
    });

    it("no answer from the worker (it was asleep or errored) is also only a warning", async () => {
      connected();
      lastError = { message: "Could not establish connection" };
      loadPopup((_m, cb) => cb(undefined));
      await flush();
      await flush();
      expect(el("view-auth").classList.contains("hidden")).toBe(true);
      expect(store).toMatchObject({ authToken: "at", refreshToken: "rt" });
    });

    it("only a definitive loss of the connection shows the pairing screen and clears the tokens", async () => {
      connected();
      const { send } = asks((cb) => cb({ success: true, authenticated: false, approvalStatus: "unauthenticated" }));
      loadPopup(send);
      await flush();
      await flush();
      expect(el("view-auth").classList.contains("hidden")).toBe(false);
      expect(store).toMatchObject({ authToken: "", refreshToken: "" });
    });

    it("an unapproved account is shown as waiting and the controls stay locked", async () => {
      connected();
      store.approvalStatus = "pending";
      const { send } = asks((cb) => cb({ success: true, authenticated: true, approvalStatus: "pending" }));
      loadPopup(send);
      await flush();
      await flush();
      expect(el("view-pending").classList.contains("hidden")).toBe(false);
      expect(el("badge-approval").textContent).toBe("Pending Approval");
    });

    it("nothing stored: no verification is requested and the connect screen is shown", async () => {
      const { sent, send } = asks(() => {});
      loadPopup(send);
      await flush();
      expect(sent).not.toContain("CHECK_APPROVAL");
      expect(el("view-auth").classList.contains("hidden")).toBe(false);
    });

    it("the popup source has no refresh code of its own", () => {
      expect(popupSource).not.toMatch(/extension\/refresh/);
      expect(popupSource).not.toMatch(/refreshAccessToken/);
    });
  });
});
