// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  managerId: "m1",
  managerOrg: "orgA",
  rpcRows: null as null | Row[],
  rpc: {} as Record<string, unknown>,
  props: null as null | { employeeStatuses: Array<Record<string, unknown>> },
  refresh: vi.fn(),
  channels: [] as Array<{ name: string; filter: Record<string, unknown>; cb: () => void }>,
  removed: 0,
}));

// Stand-in for Supabase with RLS: a manager can only read their own workspace.
class Query implements PromiseLike<{ data: unknown; error: null }> {
  private rows: Row[];
  private max = Infinity;
  private single = false;
  constructor(private table: string) {
    this.rows = (h.tables[table] || []).filter(
      (r) => r.organization_id === undefined || r.organization_id === h.managerOrg,
    );
  }
  select() { return this; }
  private f(fn: (r: Row) => boolean) { this.rows = this.rows.filter(fn); return this; }
  eq(k: string, v: unknown) { return this.f((r) => r[k] === v); }
  neq(k: string, v: unknown) { return this.f((r) => r[k] !== v); }
  in(k: string, v: unknown[]) { return this.f((r) => v.includes(r[k])); }
  gte(k: string, v: string) { return this.f((r) => String(r[k]) >= v); }
  not(k: string) { return this.f((r) => r[k] != null); }
  order(k: string, o?: { ascending?: boolean }) {
    // The id is only a tie-break after the real sort column.
    if (k === "id") return this;
    const dir = o?.ascending === false ? -1 : 1;
    this.rows = [...this.rows].sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : 1) * dir);
    return this;
  }
  limit(n: number) { this.max = n; return this; }
  range(from: number, to: number) { this.rows = this.rows.slice(from, to + 1); return this; }
  maybeSingle() { this.single = true; return this; }
  then<A = { data: unknown; error: null }, B = never>(
    ok?: ((v: { data: unknown; error: null }) => A | PromiseLike<A>) | null,
    fail?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    const rows = this.rows.slice(0, this.max);
    return Promise.resolve({ data: this.single ? rows[0] ?? null : rows, error: null }).then(ok, fail);
  }
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => new Query(t),
    // Without rows it mirrors a database where the newer migrations are not applied yet.
    rpc: async (fn: string) =>
      fn in h.rpc
        ? { data: h.rpc[fn], error: null }
        : h.rpcRows && !["team_hours_today", "attendance_exceptions"].includes(fn)
          ? { data: h.rpcRows, error: null }
          : { data: null, error: { code: "PGRST202", message: "function not found" } },
    auth: { getUser: async () => ({ data: { user: { id: h.managerId } } }) },
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({
  resolveUserSystemRole: async () => ({ role: "manager", approvalStatus: "approved" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  useRouter: () => ({ refresh: h.refresh }),
}));
vi.mock("@/app/manager/dashboard-client", () => ({
  TeamDashboardClient: (p: { employeeStatuses: Array<Record<string, unknown>> }) => {
    h.props = p;
    return null;
  },
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channel = (name: string) => {
      const entry = { name, filter: {} as Record<string, unknown>, cb: () => {} };
      h.channels.push(entry);
      const api = {
        on: (_t: string, filter: Record<string, unknown>, cb: () => void) => {
          entry.filter = filter;
          entry.cb = cb;
          return api;
        },
        subscribe: () => api,
      };
      return api;
    };
    return { channel, removeChannel: () => { h.removed++; } };
  },
}));

import ManagerDashboardPage from "@/app/manager/page";
import {
  LIVE_ACTIVITY_GAP_MS,
  LIVE_REFRESH_DEBOUNCE_MS,
  LIVE_REFRESH_FALLBACK_MS,
  useLiveRefresh,
} from "@/components/dashboard/use-live-refresh";

const recent = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString();
const member = (id: string, org = "orgA") => ({
  id: `om-${id}`, user_id: id, organization_id: org, role: "member",
  approval_status: "approved", created_at: recent(9999),
});
const profile = (id: string) => ({ id, email: `${id}@x.io`, full_name: id, username: id, role: "member", approval_status: "approved", created_at: recent(9999) });
const shift = (id: string, user: string, org = "orgA") => ({
  id, user_id: user, organization_id: org, status: "active", started_at: recent(600), ended_at: null,
});
const tick = (id: string, user: string, app: string, ago: number, extra: Row = {}) => ({
  id, user_id: user, organization_id: "orgA", session_id: `s-${user}`, event_type: "active_tick",
  window_title: `${app} page`, app_name: app, recorded_at: recent(ago), payload: {}, ...extra,
});

async function loadStatuses() {
  render(await ManagerDashboardPage());
  return Object.fromEntries(
    (h.props!.employeeStatuses as Array<{ userId: string }>).map((e) => [e.userId, e]),
  ) as unknown as Record<string, { status: string; asOf?: string; lastApp: string | null; lastWindow: string | null; sessionId: string | null }>;
}

beforeEach(() => {
  h.props = null;
  h.rpcRows = null;
  h.rpc = {};
  h.refresh.mockReset();
  h.channels = [];
  h.removed = 0;
  h.tables = {
    organizations: [{ id: "orgA", name: "Team A" }],
    organization_members: [
      { id: "mgr", user_id: "m1", organization_id: "orgA", role: "manager", approval_status: "approved" },
      member("u1"), member("u2"), member("x1", "orgB"),
    ],
    profiles: ["u1", "u2", "x1"].map(profile),
    work_sessions: [shift("s-u1", "u1"), shift("s-u2", "u2"), shift("s-x1", "x1", "orgB")],
    activity_events: [],
    daily_reports: [], manager_notifications: [], time_entries: [],
  };
});

afterEach(cleanup);

describe("manager dashboard shows live member status", () => {
  it("shows Working with app and window title for a fresh active tick", async () => {
    h.tables.activity_events = [tick("e1", "u1", "GitHub", 5)];
    const s = await loadStatuses();
    expect(s.u1).toMatchObject({ status: "working", lastApp: "GitHub", lastWindow: "GitHub page", sessionId: "s-u1" });
  });

  it("an open shift without any tick is Offline, never Working", async () => {
    const s = await loadStatuses();
    expect(s.u2).toMatchObject({ status: "offline", lastApp: null });
  });

  it("a tick older than the freshness window is Offline", async () => {
    h.tables.activity_events = [tick("e1", "u1", "GitHub", 400)];
    expect((await loadStatuses()).u1.status).toBe("offline");
  });

  it("idle ticks show Idle, a paused shift shows On Break, no shift shows Off Shift", async () => {
    h.tables.activity_events = [tick("e1", "u1", "GitHub", 5, { event_type: "idle_tick" })];
    h.tables.work_sessions = [
      shift("s-u1", "u1"),
      { ...shift("s-u2", "u2"), status: "paused" },
    ];
    h.tables.organization_members.push(member("u3"));
    h.tables.profiles.push(profile("u3"));
    const s = await loadStatuses();
    expect(s.u1.status).toBe("idle");
    expect(s.u2.status).toBe("on_break");
    expect(s.u3.status).toBe("off_shift");
  });

  it("ignores a tick from before the current shift began", async () => {
    h.tables.activity_events = [tick("old", "u1", "GitHub", 700)];
    h.tables.work_sessions = [{ ...shift("s-u1", "u1"), started_at: recent(60) }];
    expect((await loadStatuses()).u1.status).toBe("offline");
  });

  it("still shows activity whose shift link could not be verified at upload", async () => {
    h.tables.activity_events = [tick("e1", "u1", "GitHub", 5, { session_id: null })];
    expect((await loadStatuses()).u1.lastApp).toBe("GitHub");
  });

  it("uses the newest tick and passes the server time and freshness to the page", async () => {
    h.tables.activity_events = [tick("old", "u1", "GitHub", 60), tick("new", "u1", "Figma", 5)];
    const s = await loadStatuses();
    expect(s.u1.lastApp).toBe("Figma");
    expect(Number.isFinite(Date.parse(String((h.props as unknown as { asOf: string }).asOf)))).toBe(true);
    expect((h.props as unknown as { freshSeconds: number }).freshSeconds).toBe(150);
  });

  it("uses the one-row-per-member function when it exists", async () => {
    h.rpcRows = [
      { user_id: "u1", event_type: "active_tick", window_title: "Doc", app_name: "Docs", recorded_at: recent(5) },
    ];
    const s = await loadStatuses();
    expect(s.u1).toMatchObject({ status: "working", lastApp: "Docs" });
  });

  it.each([
    ["on a break", "paused", 5],
    ["offline", "active", 400],
    ["off shift", null, 5],
  ])("sends no app or title to the page for someone %s", async (_who, status, ago) => {
    h.tables.work_sessions = status ? [{ ...shift("s-u1", "u1"), status }] : [];
    h.tables.activity_events = [tick("e1", "u1", "GitHub", ago)];
    const s = await loadStatuses();
    expect(s.u1).toMatchObject({ lastApp: null, lastWindow: null });
    expect(JSON.stringify(h.props)).not.toContain("GitHub");
  });

  it("never exposes a page address, only app and window title", async () => {
    h.tables.activity_events = [
      tick("e1", "u1", "GitHub", 5, { payload: { url: "https://secret.example/path?token=abc", domain: "secret.example" } }),
    ];
    await loadStatuses();
    expect(JSON.stringify(h.props)).not.toMatch(/secret\.example|token=abc|https?:\/\//);
  });

  it("takes today's hours and shift problems from the database, and says so when it cannot", async () => {
    await loadStatuses();
    expect(h.props).toMatchObject({ todaySeconds: null });
    h.rpc = {
      team_hours_today: { timezone: "UTC", day: "2026-05-04", seconds: 5400 },
      attendance_exceptions: [{ kind: "overdue", user_id: "u1", session_id: "s-u1", time_entry_id: null, started_at: recent(600), scheduled_end: null }],
    };
    await loadStatuses();
    expect(h.props).toMatchObject({ todaySeconds: 5400 });
    expect(JSON.stringify(h.props)).toContain("u1: shift is past its end time");
  });

  it("never shows another workspace's members or activity", async () => {
    h.tables.activity_events = [
      { ...tick("leak", "x1", "Netflix", 1), organization_id: "orgB", session_id: "s-x1" },
    ];
    const s = await loadStatuses();
    expect(s.x1).toBeUndefined();
    expect(Object.values(s).every((e) => e.lastApp !== "Netflix")).toBe(true);
  });
});

describe("manager live refresh without manual reload", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  function Probe() {
    useLiveRefresh("orgA", "dashboard");
    return null;
  }

  it("subscribes to this workspace's activity and shifts only", () => {
    render(<Probe />);
    expect(h.channels.map((c) => c.filter)).toEqual([
      expect.objectContaining({ table: "activity_events", filter: "organization_id=eq.orgA" }),
      expect.objectContaining({ table: "work_sessions", filter: "organization_id=eq.orgA" }),
    ]);
  });

  it("refreshes once after a burst of new events", () => {
    render(<Probe />);
    const insert = h.channels[0].cb;
    insert(); insert(); insert();
    expect(h.refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(LIVE_REFRESH_DEBOUNCE_MS);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("steady activity refreshes at most once per gap, but a shift change does not wait for it", () => {
    render(<Probe />);
    const [activity, shifts] = h.channels.map((c) => c.cb);
    activity();
    vi.advanceTimersByTime(LIVE_REFRESH_DEBOUNCE_MS);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 8; i++) { activity(); vi.advanceTimersByTime(1000); }
    expect(h.refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LIVE_ACTIVITY_GAP_MS - 8000);
    expect(h.refresh).toHaveBeenCalledTimes(2);

    activity(); // waits for the gap
    shifts(); // brings it forward
    vi.advanceTimersByTime(LIVE_REFRESH_DEBOUNCE_MS);
    expect(h.refresh).toHaveBeenCalledTimes(3);
  });

  it("a hidden tab does not refresh, and catches up when it is shown again", () => {
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    render(<Probe />);
    h.channels[1].cb();
    vi.advanceTimersByTime(LIVE_REFRESH_FALLBACK_MS * 2);
    expect(h.refresh).not.toHaveBeenCalled();
    state.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LIVE_REFRESH_FALLBACK_MS);
    expect(h.refresh).toHaveBeenCalledTimes(2); // polling goes on
    state.mockRestore();
  });

  it("falls back to polling when Realtime is silent, and cleans up on unmount", () => {
    const { unmount } = render(<Probe />);
    vi.advanceTimersByTime(LIVE_REFRESH_FALLBACK_MS);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    unmount();
    vi.advanceTimersByTime(LIVE_REFRESH_FALLBACK_MS * 3);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.removed).toBe(2);
  });
});
