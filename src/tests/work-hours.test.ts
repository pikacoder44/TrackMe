import { describe, expect, it, vi } from "vitest";
import {
  addDays, countsTowardHours, describeEntry, formatHoursMinutes, groupHours, parseRange, todayIn, toZonedInput, zonedToIso,
} from "@/lib/work-hours";
import { describeAudit } from "@/lib/work-records";
import { describeExceptions } from "@/lib/attendance-exceptions";
import { aggregateEventsToAppUsage } from "@/lib/telemetry";
import { countPendingWorkApprovals, isJoinRequest, listPendingWorkApprovals } from "@/lib/manager-work";

describe("which time counts", () => {
  it.each([
    ["automatic", "pending", true, "Recorded"],
    ["automatic", "approved", true, "Recorded"],
    ["automatic", "rejected", false, "Not counted"],
    ["manual", "pending", false, "Waiting for review"],
    ["manual", "approved", true, "Approved"],
    ["manual", "rejected", false, "Not counted"],
    ["break", "approved", false, "Recorded"],
  ])("%s + %s counts: %s (%s)", (entry_type, approval_status, counts, label) => {
    expect(countsTowardHours({ entry_type, approval_status })).toBe(counts);
    expect(describeEntry({ entry_type, approval_status }).label).toBe(label);
  });
  it("a correction is named as one, unless it no longer counts", () => {
    expect(describeEntry({ entry_type: "automatic", approval_status: "pending", flag_reason: "adjusted" }).label).toBe("Corrected");
    expect(describeEntry({ entry_type: "automatic", approval_status: "rejected", flag_reason: "adjusted" }).label).toBe("Not counted");
  });
});

describe("the review queue", () => {
  it.each([listPendingWorkApprovals, countPendingWorkApprovals])("holds manual time only", async (load) => {
    const eq = vi.fn();
    const q: Record<string, unknown> = {};
    for (const m of ["select", "in", "order"]) q[m] = () => q;
    q.eq = (...args: unknown[]) => { eq(...args); return q; };
    q.then = (res: (v: unknown) => void) => res({ data: [], error: null });
    await load({ from: () => q } as never, ["o1"]);
    expect(eq.mock.calls).toEqual([["entry_type", "manual"], ["approval_status", "pending"]]);
  });
  it("joining a team is a separate decision", () => {
    expect(isJoinRequest("pending", "approved")).toBe(true); // invited back after leaving
    expect(isJoinRequest("approved", "pending")).toBe(true);
    expect(isJoinRequest("approved", "approved")).toBe(false);
    expect(isJoinRequest("rejected", "pending")).toBe(false);
  });
});

describe("dates and time zones", () => {
  it("turns a team wall-clock time into the right instant, across clock changes", () => {
    expect(zonedToIso("2026-01-15T17:30", "America/New_York")).toBe("2026-01-15T22:30:00.000Z");
    expect(zonedToIso("2026-07-15T17:30", "America/New_York")).toBe("2026-07-15T21:30:00.000Z");
    expect(zonedToIso("2026-03-08T03:30", "America/New_York")).toBe("2026-03-08T07:30:00.000Z"); // just after the jump
    expect(zonedToIso("2026-05-04T00:00", "Asia/Karachi")).toBe("2026-05-03T19:00:00.000Z");
    expect(zonedToIso("nonsense", "UTC")).toBeNull();
    expect(zonedToIso("2026-13-40T99:99", "UTC")).toBeNull();
  });
  it("round-trips", () => {
    for (const zone of ["UTC", "Asia/Kolkata", "Pacific/Auckland", "America/St_Johns"]) {
      expect(toZonedInput(new Date(zonedToIso("2026-10-05T23:59", zone)!), zone)).toBe("2026-10-05T23:59");
    }
  });
  it("today depends on the team's clock", () => {
    const now = new Date("2026-05-04T23:30:00Z");
    expect(todayIn("UTC", now)).toBe("2026-05-04");
    expect(todayIn("Asia/Karachi", now)).toBe("2026-05-05");
  });
  it("accepts sensible ranges only", () => {
    const today = "2026-05-10";
    expect(parseRange({ from: "2026-05-01", to: "2026-05-03" }, today)).toEqual({ from: "2026-05-01", to: "2026-05-03" });
    expect(parseRange({ range: "7" }, today)).toEqual({ from: "2026-05-04", to: today });
    const fallback = { from: "2026-04-11", to: today };
    for (const bad of [undefined, {}, { from: "2026-05-09", to: "2026-05-01" }, { from: "x", to: "y" }, { from: "2026-02-31", to: "2026-03-01" }, { range: "9999" }]) {
      expect(parseRange(bad, today)).toEqual(fallback);
    }
    expect(parseRange({ from: "2000-01-01", to: "2026-05-01" }, today).from).toBe(addDays("2026-05-01", -365));
  });
  it("groups by day, week from Monday, and month, keeping empty periods", () => {
    const rows = [
      { day: "2026-05-01", seconds: 3600 }, // Friday
      { day: "2026-05-03", seconds: 3600 }, // Sunday, same week
      { day: "2026-05-04", seconds: 7200 }, // Monday
    ];
    expect(groupHours(rows, "2026-05-01", "2026-05-04", "day").map((d) => d.hours)).toEqual([1, 0, 1, 2]);
    expect(groupHours(rows, "2026-05-01", "2026-05-04", "week")).toEqual([{ day: "Apr 27", hours: 2 }, { day: "May 4", hours: 2 }]);
    expect(groupHours(rows, "2026-04-30", "2026-05-04", "month")).toEqual([{ day: "Apr 2026", hours: 0 }, { day: "May 2026", hours: 4 }]);
  });
  it("formats", () => {
    expect([null, -5, 59, 60, 3660].map(formatHoursMinutes)).toEqual(["0m", "0m", "0m", "1m", "1h 1m"]);
  });
});

describe("plain words for managers", () => {
  it("describes changes with who, when and why, and hides operations it does not know", () => {
    const row = (operation: string, detail: Record<string, unknown>, actor = "m1") => ({ id: 1, actor_id: actor, operation, detail, created_at: "2026-05-04T10:00:00Z" });
    const items = describeAudit(
      [
        row("adjust_entry", { old_duration_seconds: 28800, new_duration_seconds: 25200, reason: "Left early" }),
        row("review_entry", { new: "rejected", note: "Duplicate" }),
        row("scheduled_clock_out", { endedAt: "2026-05-04T17:00:00Z" }, "00000000-0000-0000-0000-000000000000"),
        row("manager_clock_out", { endedAt: "2026-05-04T17:00:00Z", reason: "Forgot" }, "gone"),
        row("some_future_thing", {}),
      ],
      new Map([["m1", "Mia"]]),
      (iso) => iso.slice(11, 16),
    );
    expect(items.map(({ who, what, reason }) => [who, what, reason])).toEqual([
      ["Mia", "Changed hours from 8h 0m to 7h 0m", "Left early"],
      ["Mia", "Declined time", "Duplicate"],
      ["Automatic", "Shift ended on schedule", null],
      ["A manager", "Ended the shift at 17:00", "Forgot"],
    ]);
  });
  it("lists shift problems by urgency, once per member, without internal names", () => {
    const row = (kind: string, user_id: string) => ({ kind, user_id, session_id: "s", time_entry_id: null, started_at: "", scheduled_end: null });
    const items = describeExceptions(
      [row("ending_soon", "u1"), row("close_failed", "u2"), row("invalid_time", "u1"), row("invalid_time", "u1"), row("new_kind", "u1")],
      new Map([["u1", "Ann"]]),
    );
    expect(items.map((i) => i.label)).toEqual(["Former member: shift could not be ended", "Ann: time entry needs checking", "Ann: shift ends soon"]);
    expect(items[0].href).toBe("/manager/members/u2#records");
    // A manager can't act on their own shift, so the row says who can.
    const [own] = describeExceptions([row("overdue", "me")], new Map(), "me");
    expect(own).toMatchObject({ label: "You: shift is past its end time", description: "It is still open. Another manager has to end it.", href: "/manager/members/me#records" });
    const many = describeExceptions(Array.from({ length: 9 }, (_, i) => row("overdue", `u${i}`)), new Map());
    expect(many).toHaveLength(7);
    expect(many.at(-1)).toMatchObject({ count: 3 });
  });
  it("adds up app usage from counted rows exactly like from single ticks", () => {
    const single = aggregateEventsToAppUsage([
      ...Array.from({ length: 6 }, () => ({ app_name: "GitHub", event_type: "active_tick" })),
      ...Array.from({ length: 2 }, () => ({ app_name: "GitHub", event_type: "idle_tick" })),
    ]);
    expect(aggregateEventsToAppUsage([
      { app_name: "GitHub", event_type: "active_tick", count: 6 },
      { app_name: "GitHub", event_type: "idle_tick", count: 2 },
    ])).toEqual(single);
  });
});
