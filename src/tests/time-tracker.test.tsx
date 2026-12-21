// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  clockOut: vi.fn(),
  keys: [] as unknown[],
  router: { refresh: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => h.router }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const ch = { on: () => ch, subscribe: () => ch };
    return { channel: () => ch, removeChannel: () => {} };
  },
}));
vi.mock("@/app/dashboard/actions", () => ({
  clockIn: vi.fn(),
  pauseSession: vi.fn(),
  resumeSession: vi.fn(),
  clockOut: (...a: unknown[]) => h.clockOut(...a),
}));

import { TimeTracker } from "@/components/dashboard/time-tracker";

const session = { id: "s1", status: "active" as const, started_at: new Date().toISOString(), project_id: null, notes: null, organization_id: "o1" };
const att = (revision: number, open: boolean, stale = false) => ({
  state: open ? "clocked_in" : "clocked_out",
  session: open ? { sessionId: "s1", organizationId: "o1", status: "active", startedAt: session.started_at, breakSeconds: 0, stale } : null,
  revision,
  asOf: new Date().toISOString(),
});

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  h.clockOut.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const render_ = () => render(<TimeTracker organizationId="o1" activeSession={session} projects={[]} />);

describe("TimeTracker", () => {
  it("keeps the shift on screen until the server confirms the clock out", async () => {
    let finish!: (v: unknown) => void;
    h.clockOut.mockReturnValue(new Promise((r) => { finish = r; }));
    render_();
    fireEvent.click(screen.getByRole("button", { name: /clock out/i }));
    expect(await screen.findByText("Clocking out...")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^clock in$/i })).toBeNull();
    await act(async () => { finish({ success: true, outcome: "applied", attendance: att(2, false) }); });
    expect(await screen.findByRole("button", { name: /^clock in$/i })).toBeTruthy();
  });

  it("a refused clock out shows a short message and keeps the shift", async () => {
    h.clockOut.mockResolvedValue({ error: "You're not clocked in.", code: "no_open_session" });
    render_();
    fireEvent.click(screen.getByRole("button", { name: /clock out/i }));
    expect(await screen.findByText("You're not clocked in.")).toBeTruthy();
  });

  it("retries after an unknown outcome reuse the key; a new action gets a new one", async () => {
    h.clockOut.mockResolvedValueOnce({ error: "Try again.", code: "internal" })
      .mockResolvedValueOnce({ error: "Try again.", code: "internal" })
      .mockResolvedValueOnce({ error: "You're not clocked in.", code: "no_open_session" })
      .mockResolvedValue({ error: "x", code: "no_open_session" });
    render_();
    const click = async () => { fireEvent.click(screen.getByRole("button", { name: /clock out/i })); await screen.findAllByRole("alert"); };
    await click(); await click(); await click(); await click();
    const keys = h.clockOut.mock.calls.map((c) => c[1]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]); // third attempt is still the same action
    expect(keys[3]).not.toBe(keys[0]); // after a refusal the next click is new
  });

  it("warns about a very long shift without closing it", () => {
    h.clockOut.mockReset();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ attendance: att(1, true, true) }) }));
    render_();
    return screen.findByText(/clocked in for a very long time/i);
  });
});
