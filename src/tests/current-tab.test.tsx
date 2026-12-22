// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const api = { on: () => api, subscribe: () => api };
    return { channel: () => api, removeChannel: () => {} };
  },
}));

import { EmployeeDetailClient } from "@/app/manager/members/[id]/employee-detail-client";
import type { EmployeeStatus, ManagerActivityEvent } from "@/app/manager/dashboard-client";
import { deriveLiveStatus, splitCurrentActivity } from "@/lib/live-status";

const ASOF = Date.parse("2026-01-01T12:00:00Z");
const ago = (s: number) => new Date(ASOF - s * 1000).toISOString();
const ev = (id: string, secondsAgo: number, over: Partial<ManagerActivityEvent> = {}): ManagerActivityEvent => ({
  id, userId: "u", sessionId: "s", eventType: "active_tick", appName: "GitHub", windowTitle: `Title ${id}`, recordedAt: ago(secondsAgo), ...over,
});

describe("splitCurrentActivity", () => {
  const fresh = 150_000;
  it("puts the newest fresh tick first and sorts the rest newest to oldest by timestamp", () => {
    const { current, history } = splitCurrentActivity([ev("old", 900), ev("mid", 300), ev("new", 10)], "working", ASOF, fresh);
    expect(current?.id).toBe("new");
    expect(history.map((e) => e.id)).toEqual(["mid", "old"]);
  });
  it("does not mark a stale tick as current", () => {
    const { current, history } = splitCurrentActivity([ev("a", 400), ev("b", 500)], "working", ASOF, fresh);
    expect(current).toBeNull();
    expect(history.map((e) => e.id)).toEqual(["a", "b"]);
  });
  it.each(["offline", "on_break", "off_shift"] as const)("has no current tab when %s", (status) => {
    expect(splitCurrentActivity([ev("a", 5)], status, ASOF, fresh).current).toBeNull();
  });
  it("ignores break events and future-stamped ticks as current, and drops duplicate ids", () => {
    const { current, history } = splitCurrentActivity(
      [ev("brk", 1, { eventType: "break_start" }), ev("fut", -600), ev("a", 20), ev("a", 20)], "working", ASOF, fresh);
    expect(current?.id).toBe("a");
    expect(history.filter((e) => e.id === "a")).toHaveLength(0);
    expect(history.map((e) => e.id).sort()).toEqual(["brk", "fut"]);
  });
  it("sorts by time, not by input order or text", () => {
    const { history } = splitCurrentActivity([ev("x", 3000), ev("y", 2000), ev("z", 4000)], "offline", ASOF, fresh);
    expect(history.map((e) => e.id)).toEqual(["y", "x", "z"]);
  });
});

function detail(status: "active" | "paused" | null, events: ManagerActivityEvent[], lastAt: string | null = events.map((e) => e.recordedAt).sort().at(-1) ?? null, tickType: "active_tick" | "idle_tick" = "active_tick") {
  const live = { sessionStatus: status, sessionStartedAt: status ? ago(3600) : null, lastTickType: tickType, lastActivityAt: lastAt };
  const employee: EmployeeStatus = {
    userId: "u", name: "Ann", email: "a@x.io", role: "member", status: deriveLiveStatus(live, ASOF, 150_000),
    live, sessionId: status ? "s" : null, startedAt: live.sessionStartedAt, lastApp: "GitHub", lastWindow: "Title a",
  };
  return render(
    <EmployeeDetailClient employee={employee} asOf={new Date(ASOF).toISOString()} freshSeconds={150} rawEvents={events} organizationId="o" organizationName="T" />,
  );
}

describe("Activity list", () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.now() }));
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("shows the current tab first and highlighted, then older entries newest first", () => {
    detail("active", [ev("a", 600), ev("b", 5), ev("c", 1200)]);
    const card = screen.getByTestId("activity-card");
    const cur = screen.getByTestId("current-tab");
    expect(card.contains(cur)).toBe(true);
    expect(cur.textContent).toContain("Currently working");
    expect(cur.textContent).toContain("Title b");
    expect(cur.className).toContain("glass-current");
    const items = within(screen.getByLabelText("Activity history")).getAllByRole("listitem");
    expect(items.map((i) => /Title (\w)/.exec(i.textContent || "")?.[1])).toEqual(["a", "c"]);
    // the current tab comes before the history in document order
    expect(cur.compareDocumentPosition(screen.getByLabelText("Activity history")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("highlights nothing when the newest activity is stale or the member is offline or on a break", async () => {
    detail("active", [ev("a", 600)]);
    expect(screen.queryByTestId("current-tab")).toBeNull();
    cleanup();
    detail("paused", [ev("a", 5)]);
    expect(screen.queryByTestId("current-tab")).toBeNull();
    cleanup();
    detail(null, [ev("a", 5)]);
    expect(screen.queryByTestId("current-tab")).toBeNull();
    await act(async () => {});
  });

  it("falls back for a missing app or title, and never prints a page address", () => {
    detail("active", [ev("a", 5, { appName: null, windowTitle: null })]);
    const cur = screen.getByTestId("current-tab");
    expect(cur.textContent).toContain("Web Browser");
    expect(cur.textContent).toContain("Active browser tab");
    expect(document.body.textContent).not.toMatch(/https?:\/\/|\?token=/);
  });

  it("shows the empty state when there is no activity", () => {
    detail("active", []);
    expect(screen.getByText("No application activity recorded yet.")).toBeTruthy();
    expect(screen.queryByTestId("current-tab")).toBeNull();
  });
});

// Rows exactly as PostgREST returns them from the hosted database (microseconds, +00:00 offset,
// uuid ids, a null title from an older extension build, a break event, a row with a broken time).
describe("production-shaped records", () => {
  const NOW = Date.parse("2026-12-22T19:30:00.000Z");
  const row = (id: string, at: string, over: Partial<ManagerActivityEvent> = {}): ManagerActivityEvent => ({
    id, userId: "u", sessionId: "5b1c3a52-7d0e-4c5a-9f27-0a1b2c3d4e5f", eventType: "active_tick",
    appName: "GitHub", windowTitle: "Pull request 42", recordedAt: at, ...over,
  });
  const feed = [
    row("11111111-0000-4000-8000-000000000001", "2026-12-22T19:00:03.481516+00:00", { appName: "Web Browser", windowTitle: null }),
    row("11111111-0000-4000-8000-000000000002", "2026-12-22T19:29:41.120+00:00"),
    row("11111111-0000-4000-8000-000000000003", "2026-12-22T19:29:12.5+00:00", { eventType: "idle_tick", appName: "Docs", windowTitle: "Plan" }),
    row("11111111-0000-4000-8000-000000000004", "2026-12-22T19:29:50.000+00:00", { eventType: "break_start", appName: null, windowTitle: null }),
    row("11111111-0000-4000-8000-000000000005", "not-a-date"),
  ];

  it("a recent tick wins over a newer break event, and the rest is newest first with the broken row last", () => {
    const { current, history } = splitCurrentActivity(feed, "working", NOW, 150_000);
    expect(current?.id.endsWith("2")).toBe(true);
    expect(history.map((e) => e.id.slice(-1))).toEqual(["4", "3", "1", "5"]);
  });
  it("idle member: the recent idle tick is current when it is the newest tick", () => {
    const only = feed.filter((e) => e.id.endsWith("3") || e.id.endsWith("1"));
    expect(splitCurrentActivity(only, "idle", NOW, 150_000).current?.id.endsWith("3")).toBe(true);
  });
  it("stale newest tick: nothing is current", () => {
    expect(splitCurrentActivity(feed, "working", NOW + 10 * 60_000, 150_000).current).toBeNull();
  });
  it("only broken timestamps: nothing is current and nothing crashes", () => {
    expect(splitCurrentActivity([feed[4]], "working", NOW, 150_000)).toEqual({ current: null, history: [feed[4]] });
  });

  function page(events: ManagerActivityEvent[], asOfMs: number) {
    const last = events.filter((e) => e.eventType.endsWith("_tick")).map((e) => e.recordedAt).sort().at(-1) ?? null;
    const live = { sessionStatus: "active" as const, sessionStartedAt: "2026-12-22T18:00:00+00:00", lastTickType: "active_tick" as const, lastActivityAt: last };
    const employee: EmployeeStatus = {
      userId: "u", name: "Ann", email: "a@x.io", role: "member", status: deriveLiveStatus(live, asOfMs, 150_000),
      live, sessionId: "s", startedAt: live.sessionStartedAt, lastApp: "GitHub", lastWindow: "x",
    };
    return (
      <EmployeeDetailClient employee={employee} asOf={new Date(asOfMs).toISOString()} freshSeconds={150} rawEvents={events} organizationId="o" organizationName="T" />
    );
  }

  it("a refresh that brings newer activity replaces the current tab and demotes the old one to history", () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const first = [row("a1", "2026-12-22T19:29:40+00:00", { windowTitle: "First page" })];
      const { rerender } = render(page(first, NOW));
      expect(screen.getByTestId("current-tab").textContent).toContain("First page");
      const later = NOW + 30_000;
      const second = [row("a2", "2026-12-22T19:30:20+00:00", { windowTitle: "Second page" }), ...first];
      rerender(page(second, later));
      expect(screen.getByTestId("current-tab").textContent).toContain("Second page");
      const items = within(screen.getByLabelText("Activity history")).getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0].textContent).toContain("First page");
      expect(screen.getAllByText("First page")).toHaveLength(1); // moved, not shown twice
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("renders one activity card, no separate Recent activity card, and all history uncapped and without repeats", () => {
    const many = Array.from({ length: 120 }, (_, n) => ev(`e${n}`, 10 + n * 20, { windowTitle: `Page ${n}` }));
    detail("active", [...many, many[5]]);
    expect(screen.getAllByTestId("activity-card")).toHaveLength(1);
    expect(screen.queryByText("Recent activity")).toBeNull();
    expect(screen.getAllByRole("heading", { name: "Apps and websites" })).toHaveLength(1);
    expect(screen.getByTestId("current-tab").textContent).toContain("Page 0");
    const items = within(screen.getByLabelText("Activity history")).getAllByRole("listitem");
    expect(items).toHaveLength(119);
  });

  it.each([
    ["active", "working", true], ["paused", "on break", false], [null, "off shift", false],
  ] as const)("%s shift: highlight is %s", (status, _n, shown) => {
    detail(status, [ev("a", 5)]);
    expect(screen.queryByTestId("current-tab") !== null).toBe(shown);
  });

  it("an idle member gets the Idle label, an offline one gets no highlight", () => {
    const idle = [ev("a", 5, { eventType: "idle_tick" })];
    detail("active", idle, idle[0].recordedAt, "idle_tick");
    expect(screen.getByTestId("current-tab").textContent).toContain("Current tab · Idle");
    cleanup();
    detail("active", [ev("a", 600)]);
    expect(screen.queryByTestId("current-tab")).toBeNull();
  });
});
