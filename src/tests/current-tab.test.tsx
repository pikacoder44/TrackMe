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

function detail(status: "active" | "paused" | null, events: ManagerActivityEvent[], lastAt: string | null = events.map((e) => e.recordedAt).sort().at(-1) ?? null) {
  const live = { sessionStatus: status, sessionStartedAt: status ? ago(3600) : null, lastTickType: "active_tick" as const, lastActivityAt: lastAt };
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
    const items = within(screen.getByLabelText("Recent activity")).getAllByRole("listitem");
    expect(items[0].getAttribute("data-testid")).toBe("current-tab");
    expect(items[0].textContent).toContain("Currently working");
    expect(items[0].textContent).toContain("Title b");
    expect(items[0].className).toContain("bg-lime-50");
    expect(items.slice(1).map((i) => /Title (\w)/.exec(i.textContent || "")?.[1])).toEqual(["a", "c"]);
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
    expect(screen.getByText("No activity yet.")).toBeTruthy();
    expect(screen.queryByTestId("current-tab")).toBeNull();
  });
});
