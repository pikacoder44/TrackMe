// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (change: { new: Record<string, unknown> }) => void;
type StatusCb = (status: string) => void;

const h = vi.hoisted(() => ({
  insert: null as null | ((change: { new: Record<string, unknown> }) => void),
  status: null as null | ((s: string) => void),
  filter: null as null | Record<string, unknown>,
  channelName: "",
  removed: 0,
  fetchRows: [] as Record<string, unknown>[],
  fetches: 0,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channel = {
      on(_t: string, filter: Record<string, unknown>, cb: Handler) {
        h.filter = filter;
        h.insert = cb;
        return channel;
      },
      subscribe(cb: StatusCb) {
        h.status = cb;
        return channel;
      },
    };
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: async () => {
        h.fetches++;
        return { data: h.fetchRows, error: null };
      },
    };
    return {
      channel: (name: string) => {
        h.channelName = name;
        return channel;
      },
      removeChannel: async () => {
        h.removed++;
      },
      from: () => query,
    };
  },
}));
vi.mock("@/components/dashboard/time-tracker", () => ({ TimeTracker: () => null }));
vi.mock("@/components/dashboard/app-usage-table", () => ({
  AppUsageTable: (p: { entries: { app: string }[]; totalTrackedSeconds: number }) => (
    <div data-testid="usage">
      {p.entries.map((e) => e.app).join(",") || "empty"}|{p.totalTrackedSeconds}
    </div>
  ),
}));

import { EmployeeDashboardClient } from "@/components/dashboard/employee-dashboard-client";

const session = {
  id: "s1",
  status: "active" as const,
  started_at: "2026-12-21T09:00:00Z",
  project_id: null,
  notes: null,
  organization_id: "org1",
};
const row = (id: string, app: string, extra: Record<string, unknown> = {}) => ({
  id,
  organization_id: "org1",
  session_id: "s1",
  user_id: "u1",
  event_type: "active_tick",
  app_name: app,
  window_title: null,
  recorded_at: "2026-12-21T09:00:15Z",
  ...extra,
});

const renderClient = (initial = [] as ReturnType<typeof row>[], active: typeof session | null = session) =>
  render(
    <EmployeeDashboardClient
      userId="u1"
      organizationId="org1"
      activeSession={active}
      projects={[]}
      initialEvents={initial}
    />,
  );

describe("member live activity feed", () => {
  beforeEach(() => {
    Object.assign(h, { insert: null, status: null, filter: null, removed: 0, fetchRows: [], fetches: 0 });
  });
  afterEach(cleanup);

  it("subscribes only to the member's own events and shows the empty state", () => {
    renderClient();
    expect(h.filter).toMatchObject({ table: "activity_events", event: "INSERT", filter: "user_id=eq.u1" });
    expect(screen.getByTestId("usage").textContent).toBe("empty|0");
  });

  it("shows a new event without any refresh", () => {
    renderClient();
    act(() => h.insert!({ new: row("e1", "GitHub") }));
    expect(screen.getByTestId("usage").textContent).toBe("GitHub|15");
  });

  it("does not double count a duplicate or a server-seeded event", () => {
    renderClient([row("e1", "GitHub")]);
    act(() => {
      h.insert!({ new: row("e1", "GitHub") });
      h.insert!({ new: row("e2", "Figma") });
      h.insert!({ new: row("e2", "Figma") });
    });
    expect(screen.getByTestId("usage").textContent).toMatch(/\|30$/);
  });

  it("ignores events from another workspace or another shift", () => {
    renderClient();
    act(() => {
      h.insert!({ new: row("e1", "Spy", { organization_id: "org2" }) });
      h.insert!({ new: row("e2", "Old", { session_id: "s0" }) });
    });
    expect(screen.getByTestId("usage").textContent).toBe("empty|0");
  });

  it("catches up after connecting and after a reconnect, without duplicates", async () => {
    renderClient();
    h.fetchRows = [row("e1", "GitHub")];
    await act(async () => h.status!("SUBSCRIBED"));
    expect(h.fetches).toBe(1);
    expect(screen.getByTestId("usage").textContent).toBe("GitHub|15");

    await act(async () => h.status!("CHANNEL_ERROR"));
    expect(screen.getByRole("status").textContent).toMatch(/Reconnecting/);

    h.fetchRows = [row("e2", "Figma"), row("e1", "GitHub")];
    await act(async () => h.status!("SUBSCRIBED"));
    expect(h.fetches).toBe(2);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("usage").textContent).toMatch(/\|30$/);
  });

  it("unsubscribes on unmount and does not subscribe without a shift", () => {
    const { unmount } = renderClient();
    unmount();
    expect(h.removed).toBe(1);

    h.channelName = "";
    renderClient([], null);
    expect(h.channelName).toBe("");
  });
});
