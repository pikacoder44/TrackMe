import { createRequire } from "module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createVault, tokenUserId } = require("../../extension/sync-engine.js") as {
  createVault: (deps: unknown) => { get: (k: string[]) => Promise<Record<string, unknown>>; set: (i: object) => Promise<void> };
  tokenUserId: (token: string) => string | null;
};

/** Just the part of IndexedDB the vault uses. */
function memoryIndexedDB() {
  const data = new Map<string, unknown>();
  const request = <T>(result: T) => {
    const r = { result } as { result: T; onsuccess?: () => void; onupgradeneeded?: () => void };
    queueMicrotask(() => r.onsuccess?.());
    return r;
  };
  const db = {
    transaction: () => {
      const tx = {
        oncomplete: undefined as undefined | (() => void),
        objectStore: () => ({ get: (k: string) => request(data.get(k)), put: (v: unknown, k: string) => void data.set(k, v) }),
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  };
  return { data, open: () => request(db) };
}
function setup(initial: Record<string, unknown> = {}) {
  const local: Record<string, unknown> = { ...initial };
  const indexedDB = memoryIndexedDB();
  const vault = createVault({
    indexedDB,
    local: {
      get: async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in local).map((k) => [k, local[k]])),
      set: async (items: object) => void Object.assign(local, items),
    },
  });
  return { vault, local, indexedDB };
}
const JWT = `h.${Buffer.from(JSON.stringify({ sub: "u1", exp: 9, email: "a@x.io" })).toString("base64url")}.signature`;
const SECRETS = { authToken: JWT, refreshToken: "REFRESH", deviceKeys: { u1: "DEVICE" }, webGrant: { verifier: "VERIFIER" } };

describe("where the extension keeps secrets", () => {
  it("storage.local, which content scripts can read, never holds a usable credential", async () => {
    const { vault, local } = setup();
    await vault.set({ ...SECRETS, userProfile: { id: "u1" } });
    const readable = JSON.stringify(local);
    for (const secret of ["signature", "REFRESH", "DEVICE", "VERIFIER", "a@x.io"]) expect(readable).not.toContain(secret);
    expect(tokenUserId(local.authToken as string)).toBe("u1");
    expect(await vault.get(Object.keys(SECRETS))).toEqual(SECRETS);
  });

  it("moves what an older version stored, then never reads it back from there", async () => {
    const { vault, local } = setup({ authToken: JWT, refreshToken: "REFRESH" });
    expect((await vault.get(["refreshToken"])).refreshToken).toBe("REFRESH");
    expect(local.refreshToken).toBe("stored");
    // A content script writing here changes nothing: not the token, and not where it is sent.
    Object.assign(local, { authToken: "evil", serverUrl: "https://evil.test", deviceKeys: { u1: "evil" } });
    expect(await vault.get(["authToken", "serverUrl", "deviceKeys"])).toEqual({ authToken: JWT });
  });

  it("clearing the connection leaves nothing behind", async () => {
    const { vault } = setup();
    await vault.set(SECRETS);
    await vault.set({ authToken: "", refreshToken: "" });
    expect(await vault.get(["authToken", "refreshToken"])).toEqual({ authToken: "", refreshToken: "" });
  });
});
