import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { isNewerAttendance } from "@/lib/attendance/freshness";
import { createActionKeys, outcomeOf } from "@/lib/attendance/action-keys";

const require = createRequire(import.meta.url);
const ext = require("../../extension/sync-engine.js") as {
  isNewerAttendance: typeof isNewerAttendance;
  createSessionReconciler: (d: unknown) => () => Promise<Record<string, unknown>>;
};

const at = (revision: number, s = 0) => ({ revision, asOf: new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString() });

// The dashboard and the extension must answer these identically.
describe.each([
  ["dashboard", isNewerAttendance],
  ["extension", ext.isNewerAttendance],
])("%s: older attendance answers never win", (_n, newer) => {
  it("accepts the first answer, and answers from an older server (no revision)", () => {
    expect(newer(null, at(1))).toBe(true);
    expect(newer(at(5), { asOf: at(1).asOf } as never)).toBe(true);
    expect(newer(at(5), null)).toBe(false);
  });
  it("shift A -> no shift -> shift B, delivered out of order", () => {
    const a = at(2, 1); // shift A open
    const none = at(3, 2); // clocked out: no shift
    const b = at(4, 3); // shift B open
    let held = b;
    expect(newer(held, none)).toBe(false);
    expect(newer(held, a)).toBe(false);
    held = none;
    expect(newer(held, a)).toBe(false);
    expect(newer(held, b)).toBe(true);
  });
  it("same revision: later read wins, earlier does not", () => {
    expect(newer(at(3, 5), at(3, 9))).toBe(true);
    expect(newer(at(3, 9), at(3, 5))).toBe(false);
  });
});

describe("one idempotency key per intentional action", () => {
  const make = () => { let n = 0; return createActionKeys(() => `k${++n}`); };
  it("reuses the key while the outcome is unknown, then moves on", () => {
    const k = make();
    const first = k.keyFor("clock_in");
    k.settle("clock_in", "unknown");
    expect(k.keyFor("clock_in")).toBe(first);
    k.settle("clock_in", "confirmed");
    expect(k.keyFor("clock_in")).not.toBe(first);
  });
  it("a refused action ends it too; different operations never share a key", () => {
    const k = make();
    const a = k.keyFor("break_start", "s1");
    k.settle("break_start", "refused", "s1");
    expect(k.keyFor("break_start", "s1")).not.toBe(a);
    expect(k.keyFor("clock_out", "s1")).not.toBe(k.keyFor("break_start", "s1"));
  });
  it("only an internal error leaves the outcome unknown", () => {
    expect(outcomeOf({})).toBe("confirmed");
    expect(outcomeOf({ error: "x", code: "no_open_session" })).toBe("refused");
    expect(outcomeOf({ error: "x", code: "internal" })).toBe("unknown");
  });
});

describe("extension reconciler ignores stale attendance answers", () => {
  function run(stored: Record<string, unknown>, answer: Record<string, unknown>) {
    const store = { ...stored };
    const reconcile = ext.createSessionReconciler({
      getStorage: async () => ({ ...store }),
      setStorage: async (p: Record<string, unknown>) => { Object.assign(store, p); },
      fetchCurrent: async () => ({ ok: true, ...answer }),
    });
    return reconcile().then((r) => ({ r, store }));
  }
  it("drops an older answer and keeps the newer shift state", async () => {
    const { r, store } = await run(
      { sessionId: "B", sessionStatus: "active", attendanceRevision: 4, attendanceAsOf: at(4, 3).asOf },
      { session: null, attendance: at(3, 2) },
    );
    expect(r.stale).toBe(true);
    expect(store.sessionId).toBe("B");
  });
  it("applies a newer answer and stamps its revision", async () => {
    const { store } = await run(
      { sessionId: "A", sessionStatus: "active", attendanceRevision: 2, attendanceAsOf: at(2).asOf },
      { session: null, attendance: at(3, 2) },
    );
    expect(store.attendanceRevision).toBe(3);
    expect(store.sessionStatus).not.toBe("active");
  });
});

describe("extension worker and popup wiring", () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, "../..", p), "utf8");
  it("worker: no online listener, alarm checked before create, recovery hooks present", () => {
    const bg = read("extension/background.js");
    expect(bg).not.toMatch(/self\.addEventListener\(\s*["']online/);
    expect(bg.indexOf("alarms.get(SYNC_ALARM_NAME")).toBeGreaterThan(-1);
    expect(bg.indexOf("alarms.get(SYNC_ALARM_NAME")).toBeLessThan(bg.indexOf("alarms.create(SYNC_ALARM_NAME"));
    expect(bg).toMatch(/onStartup\.addListener\(\(\) => recover/);
    expect(bg).toMatch(/onInstalled\.addListener\(\(\) => recover/);
  });
  it("popup: separate Shift and Monitoring lines, no attendance buttons", () => {
    const html = read("extension/popup.html");
    expect(html).toContain("Monitoring:");
    expect(html).not.toMatch(/btn(ClockIn|ClockOut|StartBreak|EndBreak)/);
    expect(read("extension/popup.js")).toContain("Shift:");
    expect(read("extension/popup.js")).not.toMatch(/handle(ClockIn|ClockOut|StartBreak|EndBreak)/);
  });
});
