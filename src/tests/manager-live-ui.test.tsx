// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const api = { on: () => api, subscribe: () => api };
    return { channel: () => api, removeChannel: () => {} };
  },
}));

import { TeamDashboardClient, formatLastSeen, type EmployeeStatus } from "@/app/manager/dashboard-client";
import { deriveLiveStatus } from "@/lib/live-status";

const ASOF = Date.parse("2026-01-01T12:00:00Z");
const ago = (s: number) => new Date(ASOF - s * 1000).toISOString();

function emp(id: string, name: string, over: Partial<EmployeeStatus["live"]> & { app?: string; title?: string } = {}): EmployeeStatus {
  const live = {
    sessionStatus: "active" as "active" | "paused" | null,
    sessionStartedAt: ago(3600),
    lastTickType: "active_tick" as "active_tick" | "idle_tick" | null,
    lastActivityAt: ago(10) as string | null,
    ...over,
  };
  return {
    userId: id, name, email: `${id}@x.io`, role: "member",
    status: deriveLiveStatus(live, ASOF, 150_000),
    live, sessionId: live.sessionStatus ? `s-${id}` : null, startedAt: live.sessionStartedAt,
    lastApp: over.app ?? "GitHub", lastWindow: over.title ?? "Pull request #7",
  };
}

const people = [
  emp("a", "Ann Working"),
  emp("b", "Ben Idle", { lastTickType: "idle_tick" }),
  emp("c", "Cy Break", { sessionStatus: "paused" }),
  emp("d", "Di Silent", { lastActivityAt: ago(400) }),
  emp("e", "Ed Away", { sessionStatus: null, sessionStartedAt: null, lastTickType: null, lastActivityAt: null }),
];

const renderDash = (list = people) =>
  render(<TeamDashboardClient organizationName="T" organizationId="o" employeeStatuses={list} asOf={new Date(ASOF).toISOString()} freshSeconds={150} currentUserRole="manager" />);
const row = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

beforeEach(() => vi.useFakeTimers({ now: Date.now() }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("manager live status UI", () => {
  it("shows all five states with plain labels", () => {
    renderDash();
    expect(within(row("Ann Working")).getByText("Working")).toBeTruthy();
    expect(within(row("Ben Idle")).getByText("Idle")).toBeTruthy();
    expect(within(row("Cy Break")).getByText("On Break")).toBeTruthy();
    expect(within(row("Di Silent")).getByText("Offline")).toBeTruthy();
    expect(within(row("Ed Away")).getByText("Off Shift")).toBeTruthy();
  });

  it("shows app, window title and last seen for working and idle members", () => {
    renderDash();
    const r = within(row("Ann Working"));
    expect(r.getByText("GitHub")).toBeTruthy();
    expect(r.getByText("Pull request #7")).toBeTruthy();
    expect(r.getByText("Just now")).toBeTruthy();
    expect(within(row("Ben Idle")).getByText("Pull request #7")).toBeTruthy();
  });

  it("does not show old activity as current for offline, break or off-shift members", () => {
    renderDash();
    for (const name of ["Cy Break", "Di Silent", "Ed Away"]) {
      expect(within(row(name)).queryByText("GitHub")).toBeNull();
      expect(within(row(name)).queryByText("Pull request #7")).toBeNull();
    }
    expect(within(row("Di Silent")).getByText("Last seen 6 min ago")).toBeTruthy();
  });

  it("turns a silent member Offline and updates last seen as time passes, with no refresh", () => {
    renderDash([emp("a", "Ann Working")]);
    expect(within(row("Ann Working")).getByText("Working")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(165_000); });
    const r = within(row("Ann Working"));
    expect(r.getByText("Offline")).toBeTruthy();
    expect(r.getByText("Last seen 2 min ago")).toBeTruthy();
    expect(r.queryByText("Pull request #7")).toBeNull();
  });

  it("filters by the new states and shows an empty state with no members", () => {
    renderDash();
    expect(screen.getByRole("button", { name: /Off Shift/ })).toBeTruthy();
    cleanup();
    renderDash([]);
    expect(screen.getByText("No team members yet")).toBeTruthy();
  });
});

describe("formatLastSeen", () => {
  it("formats ages", () => {
    expect(formatLastSeen(null, ASOF)).toBe("No activity yet");
    expect(formatLastSeen(ago(5), ASOF)).toBe("Just now");
    expect(formatLastSeen(ago(130), ASOF)).toBe("2 min ago");
    expect(formatLastSeen(ago(7300), ASOF)).toBe("2 h ago");
  });

  it("shows a plain fallback, not a blank, when a working member has no app or title yet", () => {
    const bare = { ...emp("f", "Fay Bare"), lastApp: null, lastWindow: null };
    renderDash([bare, emp("g", "Gus Titled")]);
    expect(within(row("Fay Bare")).getByText("Active in browser")).toBeTruthy();
    expect(within(row("Fay Bare")).getByText("Working")).toBeTruthy();
    expect(within(row("Gus Titled")).getByText("GitHub")).toBeTruthy();
  });
});
