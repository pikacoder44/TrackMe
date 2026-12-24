export interface BreakEvent {
  event_type: string;
  recorded_at: string;
}

/**
 * Whether a moment lies inside the working part of a shift: before it ended and
 * not during a break. `breaks` are the shift's break_start and break_end events,
 * oldest first. All times are the server's own.
 */
export function duringWork(at: number, endedAt: string | null, breaks: BreakEvent[]): boolean {
  if (endedAt && at >= Date.parse(endedAt)) return false;
  const last = breaks.filter((b) => Date.parse(b.recorded_at) <= at).at(-1);
  return last?.event_type !== "break_start";
}

/**
 * How far the sender's clock is behind the server's, from the time the sender
 * stamped on the upload. 0 when it sent none or an absurd one.
 */
export function clockOffset(sentAt: unknown, serverNow: number, max: number): number {
  const offset = typeof sentAt === "string" ? serverNow - Date.parse(sentAt) : NaN;
  return Math.abs(offset) <= max ? offset : 0;
}
