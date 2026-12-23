// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackProvider } from "@/components/ui/feedback";
import { dueShiftNotice } from "@/lib/attendance/shift-notices";
import type { AttendanceState } from "@/lib/attendance/types";

const h = vi.hoisted(() => ({ router: { refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => h.router }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const ch = { on: () => ch, subscribe: () => ch };
    return { channel: () => ch, removeChannel: () => {} };
  },
}));
vi.mock("@/app/dashboard/actions", () => ({ clockIn: vi.fn(), pauseSession: vi.fn(), resumeSession: vi.fn(), clockOut: vi.fn() }));

import { TimeTracker } from "@/components/dashboard/time-tracker";
const engine = await import(path.join(process.cwd(), "extension/sync-engine.js"));
const ext = (engine.default ?? engine) as {
  dueShiftNotice: typeof dueShiftNotice;
  createShiftNotifier: (deps: Record<string, unknown>) => (a: AttendanceState) => Promise<unknown>;
};

const NOW = Date.parse("2026-05-04T16:55:00Z");
const END = "2026-05-04T17:00:00.000Z";
const iso = (ms: number) => new Date(ms).toISOString();
const open = (endsAt: string | null, asOf = NOW, revision = 1): AttendanceState => ({
  state: "clocked_in",
  session: { sessionId: "s1", organizationId: "o1", status: "active", startedAt: "2026-05-04T09:00:00Z", endsAt, breakSeconds: 0, stale: false },
  revision,
  asOf: iso(asOf),
});
const closed = (autoClosed: AttendanceState["autoClosed"], asOf = NOW, revision = 2): AttendanceState => ({
  state: "clocked_out", session: null, autoClosed, revision, asOf: iso(asOf),
});
const ended = { sessionId: "s1", endedAt: END };

describe.each([["dashboard", dueShiftNotice], ["extension", ext.dueShiftNotice]])("%s rule", (_name, due) => {
  it("says it from five minutes before the end, with the real number of minutes", () => {
    expect(due(open(END), NOW)?.text).toBe("Your shift ends in 5 minutes.");
    expect(due(open(END), NOW + 3.5 * 60_000)?.text).toBe("Your shift ends in 2 minutes.");
    expect(due(open(END), NOW + 4.5 * 60_000)?.text).toBe("Your shift ends in 1 minute.");
    expect(due(open(END), NOW - 1000)).toBeNull();
    expect(due(open(END), NOW + 5 * 60_000)).toBeNull(); // over: only the server can say it ended
  });
  it("says it ended only when the server closed it, and nothing without a schedule", () => {
    expect(due(closed(ended), NOW)).toMatchObject({ key: "s1:ended", text: "Your shift has ended. Your working time has been saved." });
    expect(due(closed(null), NOW)).toBeNull();
    expect(due(closed(undefined), NOW)).toBeNull();
    expect(due(open(null), NOW)).toBeNull();
  });
  it("a later end (extra time) is a new notice; the same one keeps its key", () => {
    const later = iso(NOW + 60_000);
    expect(due(open(END), NOW)?.key).toBe(due(open(END, NOW, 9), NOW + 60_000)?.key);
    expect(due(open(later), NOW)?.key).not.toBe(due(open(END), NOW)?.key);
  });
});

describe("extension notifier", () => {
  const setup = (viewing = false) => {
    const store: Record<string, unknown> = {};
    const show = vi.fn();
    const make = () => ext.createShiftNotifier({
      getStorage: async () => structuredClone(store),
      setStorage: async (v: object) => void Object.assign(store, structuredClone(v)),
      isViewingTrackMe: async () => viewing,
      show,
    });
    return { make, show, store };
  };
  it("shows each notice once, also after the worker restarts or reconnects", async () => {
    const { make, show } = setup();
    let notify = make();
    await notify(open(END)); await notify(open(END, NOW + 30_000));
    notify = make();
    await notify(open(END, NOW + 60_000));
    await notify(closed(ended)); await notify(closed(ended)); await make()(closed(ended));
    expect(show.mock.calls.map(([n]) => n.kind)).toEqual(["soon", "ended"]);
  });
  it("stays quiet while the member is looking at TrackMe, and for good", async () => {
    const { make, show, store } = setup(true);
    await make()(closed(ended));
    expect(show).not.toHaveBeenCalled();
    expect(store.shiftNoticesSeen).toEqual(["s1:ended"]);
  });
  it("survives a missing answer", async () => {
    const { make, show } = setup();
    await make()(null as never);
    expect(show).not.toHaveBeenCalled();
  });
  it("a refused notification is contained and not retried, so tracking goes on", async () => {
    const { make, show } = setup();
    show.mockRejectedValue(new Error("No permission"));
    await expect(make()(closed(ended))).rejects.toThrow();
    await expect(make()(closed(ended))).resolves.toBeNull();
    // The worker's one call site swallows it before it records activity.
    const worker = fs.readFileSync(path.join(process.cwd(), "extension/background.js"), "utf8");
    expect(worker.match(/notifyShift\(/g)).toHaveLength(1);
    expect(worker).toMatch(/await notifyShift\(outcome\.result\.attendance\)\.catch\(/);
  });
  it("asks for the one permission it needs, and never ends a shift itself", () => {
    const read = (f: string) => fs.readFileSync(path.join(process.cwd(), "extension", f), "utf8");
    expect(JSON.parse(read("manifest.json")).permissions).toContain("notifications");
    expect(read("background.js")).not.toMatch(/clock-out|clock-in|sessions\/break/);
  });
});

describe("dashboard", () => {
  let answer: AttendanceState;
  let visible = "visible";
  beforeEach(() => {
    localStorage.clear();
    visible = "visible";
    vi.useFakeTimers({ now: NOW - 60_000 });
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible as DocumentVisibilityState);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ attendance: answer }) })));
    h.router.refresh.mockClear();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const session = { id: "s1", status: "active" as const, started_at: "2026-05-04T09:00:00Z", project_id: null, notes: null, organization_id: "o1" };
  const show = () => render(<FeedbackProvider><TimeTracker organizationId="o1" activeSession={session} projects={[]} /></FeedbackProvider>);
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it("warns 5 minutes before, then shows Off Shift from the server's answer, once each", async () => {
    answer = open(END, NOW - 60_000);
    show();
    await pass(1000);
    expect(screen.queryByText(/Your shift ends in/)).toBeNull();
    answer = open(END, NOW, 1);
    await pass(61_000);
    expect(screen.getByText("Your shift ends in 5 minutes.")).toBeTruthy();
    // The server closes the shift; the page asks at the end and follows.
    answer = closed(ended, Date.parse(END) + 1000);
    await pass(5 * 60_000);
    expect(screen.getByText("Your shift has ended. Your working time has been saved.")).toBeTruthy();
    expect(screen.getByText("Off Shift")).toBeTruthy();
    expect(h.router.refresh).toHaveBeenCalled();
    // A reload does not repeat it.
    cleanup();
    show();
    await pass(1000);
    expect(screen.queryByText(/Your shift has ended/)).toBeNull();
  });

  it("does not end the shift itself when the server cannot be reached", async () => {
    answer = open(END, NOW);
    show();
    await pass(1000);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await pass(10 * 60_000);
    expect(screen.getByText("Working")).toBeTruthy();
    expect(screen.queryByText(/Your shift has ended/)).toBeNull();
  });

  it("waits until a hidden tab is looked at", async () => {
    visible = "hidden";
    answer = closed(ended);
    show();
    await pass(1000);
    expect(screen.queryByText(/Your shift has ended/)).toBeNull();
    visible = "visible";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.getByText(/Your shift has ended/)).toBeTruthy();
  });
});
