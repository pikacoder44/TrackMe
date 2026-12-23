// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/manager/members/actions", () => ({ removeMemberAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const api = { on: () => api, subscribe: () => api };
    return { channel: () => api, removeChannel: () => {} };
  },
}));

import { FeedbackProvider } from "@/components/ui/feedback";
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
    <FeedbackProvider><EmployeeDetailClient employee={employee} asOf={new Date(ASOF).toISOString()} freshSeconds={150} rawEvents={events} organizationId="o" organizationName="T" /></FeedbackProvider>,
  );
}

function pageFor(status: "active" | "paused" | null, events: ManagerActivityEvent[], asOfMs = ASOF) {
  const ticks = events.filter((e) => e.eventType.endsWith("_tick")).map((e) => e.recordedAt).sort();
  const live = { sessionStatus: status, sessionStartedAt: status ? ago(3600) : null, lastTickType: "active_tick" as const, lastActivityAt: ticks.at(-1) ?? null };
  const employee: EmployeeStatus = {
    userId: "u", name: "Ann", email: "a@x.io", role: "member", status: deriveLiveStatus(live, asOfMs, 150_000),
    live, sessionId: status ? "s" : null, startedAt: live.sessionStartedAt, lastApp: "GitHub", lastWindow: "x",
  };
  return <FeedbackProvider><EmployeeDetailClient employee={employee} asOf={new Date(asOfMs).toISOString()} freshSeconds={150} rawEvents={events} organizationId="o" organizationName="T" /></FeedbackProvider>;
}
const tableApps = () =>
  within(screen.getByLabelText("Time by app table")).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent?.replace(/(Live|Idle)$/, "").trim());
const highlighted = () => document.querySelectorAll('tr[data-current="true"]');

describe("Time by app card", () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.now() }));
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("is the only activity card: no current-tab block, no timeline, no Recent activity", () => {
    detail("active", [ev("a", 600), ev("b", 5)]);
    expect(screen.getAllByTestId("activity-card")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Time by app" })).toBeTruthy();
    expect(screen.queryByTestId("current-tab")).toBeNull();
    expect(screen.queryByLabelText("Activity history")).toBeNull();
    for (const text of ["Recent activity", "Earlier activity", "Currently working", "Current tab", "Apps and websites"]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Domain / App Name", "Category", "Productivity tag", "Activity Level %", "Inactive %", "Total Duration (HH:MM:SS)",
    ]);
  });

  it("puts the active app first and highlights only its row; the rest follow by latest timestamp, not duration", () => {
    detail("active", [
      ev("1", 5, { appName: "GitHub" }),
      ev("2", 20, { appName: "Slack" }), ev("3", 35, { appName: "Slack" }), ev("4", 50, { appName: "Slack" }), // most time, not latest
      ev("5", 100, { appName: "Gmail" }),
      ev("6", 700, { appName: "Figma" }),
      ev("7", 400, { appName: "Docs" }),
    ]);
    expect(tableApps()).toEqual(["GitHub", "Slack", "Gmail", "Docs", "Figma"]);
    expect(highlighted()).toHaveLength(1);
    expect(highlighted()[0].textContent).toContain("GitHub");
    expect(highlighted()[0].textContent).toContain("Live");
  });

  it("an app appears once however many events it has", () => {
    detail("active", [ev("a", 5), ev("b", 20), ev("c", 40), ev("d", 60, { appName: "Slack" })]);
    expect(tableApps()).toEqual(["GitHub", "Slack"]);
  });

  it("switching apps moves the highlight and the order", () => {
    const first = [ev("a", 5, { appName: "GitHub" }), ev("b", 60, { appName: "Gmail" })];
    const { rerender } = render(pageFor("active", first));
    expect(tableApps()).toEqual(["GitHub", "Gmail"]);
    expect(highlighted()[0].textContent).toContain("GitHub");
    rerender(pageFor("active", [ev("c", 2, { appName: "Gmail" }), ...first], ASOF + 3000));
    expect(tableApps()).toEqual(["Gmail", "GitHub"]);
    expect(highlighted()).toHaveLength(1);
    expect(highlighted()[0].textContent).toContain("Gmail");
  });

  it("an idle member keeps the highlight, labelled Idle", () => {
    const idle = [ev("a", 5, { eventType: "idle_tick", appName: "Docs" }), ev("b", 90, { appName: "GitHub" })];
    detail("active", idle, idle[0].recordedAt, "idle_tick");
    expect(highlighted()).toHaveLength(1);
    expect(highlighted()[0].textContent).toContain("Idle");
    expect(tableApps()[0]).toBe("Docs");
  });

  it.each([["paused", "on break"], [null, "off shift"]] as const)("%s (%s): history stays in recency order with no highlight", (status, _label) => { // eslint-disable-line @typescript-eslint/no-unused-vars
    detail(status, [ev("a", 600, { appName: "Docs" }), ev("b", 5, { appName: "GitHub" })]);
    expect(highlighted()).toHaveLength(0);
    expect(tableApps()).toEqual(["GitHub", "Docs"]);
  });

  it("offline or stale: ordered by recency, nothing highlighted", () => {
    detail("active", [ev("a", 900, { appName: "Docs" }), ev("b", 600, { appName: "GitHub" })]);
    expect(highlighted()).toHaveLength(0);
    expect(tableApps()).toEqual(["GitHub", "Docs"]);
  });

  it("keeps the duration and percentage calculations", () => {
    detail("active", [ev("a", 5), ev("b", 20), ev("c", 35, { eventType: "idle_tick" }), ev("d", 50, { appName: "Slack" })]);
    const rows = within(screen.getByLabelText("Time by app table")).getAllByRole("row");
    const gh = within(rows[1]).getAllByRole("cell").map((c) => c.textContent);
    expect(gh).toEqual(expect.arrayContaining(["Development", "67%", "33%", "00:00:45"]));
    expect(rows[1].textContent).toContain("Productive");
  });

  it("shows the empty state without events, and never prints a page address", () => {
    detail("active", []);
    expect(screen.getByText("No application activity recorded yet.")).toBeTruthy();
    cleanup();
    detail("active", [ev("a", 5, { windowTitle: "https://x.test/p?token=1" })]);
    expect(document.body.textContent).not.toMatch(/https?:\/\/|\?token=/);
  });
});

describe("horizontal scroll hint", () => {
  const sizes = { scrollWidth: 800, clientWidth: 300 };
  const original = { sw: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth"), cw: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth") };
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.now() });
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get: () => sizes.scrollWidth });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => sizes.clientWidth });
    // Like the browser: report once when observation starts.
    vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (original.sw) Object.defineProperty(HTMLElement.prototype, "scrollWidth", original.sw);
    if (original.cw) Object.defineProperty(HTMLElement.prototype, "clientWidth", original.cw);
  });

  it("shows a fade while columns are hidden, never intercepts touches, and goes away at the end", () => {
    sizes.scrollWidth = 800; sizes.clientWidth = 300;
    detail("active", [ev("a", 5)]);
    const hint = screen.getByTestId("scroll-hint");
    expect(hint.className).toContain("pointer-events-none");
    expect(hint.getAttribute("aria-hidden")).toBe("true");
    const region = screen.getByLabelText("Time by app table");
    region.scrollLeft = 500; // 800 - 300 - 500 = 0 left to scroll
    fireEvent.scroll(region);
    expect(screen.queryByTestId("scroll-hint")).toBeNull();
    region.scrollLeft = 100;
    fireEvent.scroll(region);
    expect(screen.queryByTestId("scroll-hint")).not.toBeNull();
  });

  it("is not shown when the whole table fits (desktop)", () => {
    sizes.scrollWidth = 900; sizes.clientWidth = 900;
    detail("active", [ev("a", 5)]);
    expect(screen.queryByTestId("scroll-hint")).toBeNull();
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

  it("a production-shaped feed orders apps by newest tick and highlights the freshest", () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const ticks = feed.filter((e) => e.eventType.endsWith("_tick"));
      const live = { sessionStatus: "active" as const, sessionStartedAt: "2026-12-22T18:00:00+00:00", lastTickType: "active_tick" as const, lastActivityAt: "2026-12-22T19:29:41.120+00:00" };
      const employee: EmployeeStatus = { userId: "u", name: "Ann", email: "a@x.io", role: "member", status: deriveLiveStatus(live, NOW, 150_000), live, sessionId: "s", startedAt: live.sessionStartedAt, lastApp: "GitHub", lastWindow: "x" };
      render(<FeedbackProvider><EmployeeDetailClient employee={employee} asOf={new Date(NOW).toISOString()} freshSeconds={150} rawEvents={ticks} organizationId="o" organizationName="T" /></FeedbackProvider>);
      expect(tableApps()).toEqual(["GitHub", "Docs", "Web Browser"]);
      expect(highlighted()[0].textContent).toContain("GitHub");
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });
});
