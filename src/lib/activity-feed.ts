export interface FeedEvent {
  id: string;
  session_id?: string | null;
  event_type: string;
  window_title: string | null;
  app_name: string | null;
  recorded_at: string;
}

export const FEED_LIMIT = 100;

/**
 * Merge incoming events into the feed. Events are keyed by their database id,
 * so a realtime insert that is also returned by a reconnect refetch or a
 * server refresh is only ever kept once. Result is newest-first and capped.
 * Returns the same array when nothing changed, so React can skip a re-render.
 */
export function mergeFeedEvents<T extends FeedEvent>(
  current: T[],
  incoming: T[],
  options: { sessionId?: string | null; limit?: number } = {},
): T[] {
  const limit = options.limit ?? FEED_LIMIT;
  const known = new Set(current.map((event) => event.id));
  const fresh: T[] = [];
  for (const event of incoming) {
    if (!event?.id || known.has(event.id)) continue;
    if (options.sessionId && event.session_id !== options.sessionId) continue;
    known.add(event.id);
    fresh.push(event);
  }
  if (fresh.length === 0) return current;

  return [...current, ...fresh]
    .sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at))
    .slice(0, limit);
}

/** Narrow an untyped realtime payload row to a feed event. */
export function toFeedEvent(row: unknown): FeedEvent | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.recorded_at !== "string") return null;
  if (typeof r.event_type !== "string") return null;
  const payload =
    r.payload && typeof r.payload === "object"
      ? (r.payload as Record<string, unknown>)
      : {};
  const str = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    id: r.id,
    session_id: str(r.session_id),
    event_type: r.event_type,
    window_title: str(r.window_title) ?? str(payload.window_title),
    app_name: str(r.app_name) ?? str(payload.app_name),
    recorded_at: r.recorded_at,
  };
}
