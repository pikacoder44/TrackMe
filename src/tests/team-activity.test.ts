import { describe, expect, it } from "vitest";
import { activityQueryStart, buildTeamActivity } from "@/lib/team-activity";

const NOW = new Date("2026-12-21T15:00:00Z"); // Monday
const entry = (started_at: string, duration_seconds: number | null) => ({
  started_at,
  duration_seconds,
});

describe("buildTeamActivity", () => {
  it("returns 7 consecutive days ending today, zero-filled", () => {
    const { days } = buildTeamActivity([], NOW);
    expect(days.map((d) => d.date)).toEqual([
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
      "2026-12-21",
    ]);
    expect(days.every((d) => d.seconds === 0)).toBe(true);
    expect(days[6].label).toBe("Mon 21");
  });

  it("sums shifts per day and reports hours", () => {
    const { days, totalSeconds } = buildTeamActivity(
      [
        entry("2026-12-21T08:00:00Z", 3600),
        entry("2026-12-21T13:00:00Z", 1800),
        entry("2026-12-19T09:00:00Z", 7200),
      ],
      NOW,
    );
    expect(days[6].seconds).toBe(5400);
    expect(days[6].hours).toBe(1.5);
    expect(days[4].seconds).toBe(7200);
    expect(totalSeconds).toBe(12600);
  });

  it("ignores empty, invalid and out-of-range entries", () => {
    const { totalSeconds, previousTotalSeconds } = buildTeamActivity(
      [
        entry("2026-12-21T08:00:00Z", null),
        entry("garbage", 100),
        entry("2026-12-21T08:00:00Z", -50),
        entry("2026-11-01T08:00:00Z", 9999), // older than 14 days
        entry("2026-12-22T08:00:00Z", 9999), // future
      ],
      NOW,
    );
    expect(totalSeconds).toBe(0);
    expect(previousTotalSeconds).toBe(0);
  });

  it("compares with the previous 7 days", () => {
    const up = buildTeamActivity(
      [entry("2026-12-20T09:00:00Z", 6000), entry("2026-12-10T09:00:00Z", 3000)],
      NOW,
    );
    expect(up.previousTotalSeconds).toBe(3000);
    expect(up.changePercent).toBe(100);
    expect(up.trend).toBe("up");

    const down = buildTeamActivity(
      [entry("2026-12-20T09:00:00Z", 1500), entry("2026-12-10T09:00:00Z", 3000)],
      NOW,
    );
    expect(down.changePercent).toBe(-50);
    expect(down.trend).toBe("down");
  });

  it("handles no data and no previous period", () => {
    expect(buildTeamActivity([], NOW).trend).toBe("none");
    const fresh = buildTeamActivity([entry("2026-12-21T09:00:00Z", 600)], NOW);
    expect(fresh.changePercent).toBeNull();
    expect(fresh.trend).toBe("up");
  });

  it("queries back exactly to the start of the comparison period", () => {
    expect(activityQueryStart(NOW)).toBe("2026-12-08T00:00:00.000Z");
  });
});
