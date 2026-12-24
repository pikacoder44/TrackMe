// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ change: null as null | (() => void), removed: 0 }));

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const ch = {
      on: (_t: string, _f: unknown, cb: () => void) => { h.change = cb; return ch; },
      subscribe: () => ch,
    };
    return { channel: () => ch, removeChannel: () => { h.removed++; } };
  },
}));

import { useAttendance, ATTENDANCE_POLL_MS } from "@/components/dashboard/use-attendance";
import type { AttendanceState } from "@/lib/attendance/types";

const st = (revision: number, open: boolean) =>
  ({ revision, asOf: new Date(Date.UTC(2026, 0, 1, 0, 0, revision)).toISOString(), session: open ? { id: "s" } : null }) as unknown as AttendanceState;

let fetchMock: ReturnType<typeof vi.fn>;
const answer = (a: AttendanceState) => fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ attendance: a }) });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn().mockResolvedValue({ ok: false });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); h.removed = 0; router.refresh.mockClear(); });

describe("useAttendance", () => {
  it("a Realtime notification refetches; its payload is never applied", async () => {
    const { result } = renderHook(() => useAttendance("org", st(1, false)));
    await act(async () => {});
    const before = fetchMock.mock.calls.length;
    answer(st(2, true));
    await act(async () => { h.change?.(); });
    expect(fetchMock.mock.calls.length).toBe(before + 1);
    expect(result.current.attendance.revision).toBe(2);
    expect(router.refresh).toHaveBeenCalled();
  });

  it("a colleague's shift change does not reload this person's page", async () => {
    renderHook(() => useAttendance("org", st(2, true)));
    await act(async () => {});
    answer(st(2, true));
    await act(async () => { h.change?.(); });
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("polls while visible, and an older answer never overwrites a newer one", async () => {
    const { result } = renderHook(() => useAttendance("org", st(4, true)));
    await act(async () => {});
    answer(st(3, false)); // slow answer from before the clock-out/next shift
    await act(async () => { await vi.advanceTimersByTimeAsync(ATTENDANCE_POLL_MS); });
    expect(result.current.attendance.revision).toBe(4);
    answer(st(5, false));
    await act(async () => { await vi.advanceTimersByTimeAsync(ATTENDANCE_POLL_MS); });
    expect(result.current.attendance.revision).toBe(5);
  });

  it("refetches on focus and removes its channel on unmount", async () => {
    const { unmount } = renderHook(() => useAttendance("org", st(1, false)));
    await act(async () => {});
    const n = fetchMock.mock.calls.length;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(fetchMock.mock.calls.length).toBe(n + 1);
    unmount();
    expect(h.removed).toBe(1);
  });
});
