import { describe, expect, it } from "vitest";
import { mergeFeedEvents, toFeedEvent, type FeedEvent } from "@/lib/activity-feed";

const ev = (id: string, at: string, session = "s1"): FeedEvent => ({
  id,
  session_id: session,
  event_type: "active_tick",
  window_title: null,
  app_name: "GitHub",
  recorded_at: at,
});

describe("mergeFeedEvents", () => {
  it("adds new events newest-first", () => {
    const current = [ev("a", "2026-01-01T10:00:00Z")];
    const merged = mergeFeedEvents(current, [ev("b", "2026-01-01T10:00:15Z")]);
    expect(merged.map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("never duplicates an event delivered twice (realtime + refetch)", () => {
    const current = [ev("a", "2026-01-01T10:00:00Z")];
    const merged = mergeFeedEvents(current, [
      ev("a", "2026-01-01T10:00:00Z"),
      ev("b", "2026-01-01T10:00:15Z"),
      ev("b", "2026-01-01T10:00:15Z"),
    ]);
    expect(merged.map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("returns the same array when nothing is new", () => {
    const current = [ev("a", "2026-01-01T10:00:00Z")];
    expect(mergeFeedEvents(current, [ev("a", "2026-01-01T10:00:00Z")])).toBe(current);
    expect(mergeFeedEvents(current, [])).toBe(current);
  });

  it("ignores events from another session", () => {
    const merged = mergeFeedEvents([], [ev("x", "2026-01-01T10:00:00Z", "other")], {
      sessionId: "s1",
    });
    expect(merged).toEqual([]);
  });

  it("caps the feed at the limit, dropping the oldest", () => {
    const current = [ev("a", "2026-01-01T10:00:00Z"), ev("b", "2026-01-01T10:00:15Z")];
    const merged = mergeFeedEvents(current, [ev("c", "2026-01-01T10:00:30Z")], { limit: 2 });
    expect(merged.map((e) => e.id)).toEqual(["c", "b"]);
  });
});

describe("toFeedEvent", () => {
  it("accepts a realtime row and falls back to payload fields", () => {
    expect(
      toFeedEvent({
        id: "1",
        session_id: "s1",
        event_type: "active_tick",
        recorded_at: "2026-01-01T10:00:00Z",
        payload: { app_name: "Figma", window_title: "Design" },
        window_title: null,
        app_name: null,
      }),
    ).toMatchObject({ id: "1", app_name: "Figma", window_title: "Design" });
  });

  it("rejects malformed rows", () => {
    expect(toFeedEvent(null)).toBeNull();
    expect(toFeedEvent({ id: 1 })).toBeNull();
    expect(toFeedEvent({ id: "1", recorded_at: "x" })).toBeNull();
  });
});
