import type { AttendanceState } from "./types";

export const ENDING_SOON_MS = 5 * 60 * 1000;
export const SHIFT_ENDED_TEXT = "Your shift has ended. Your working time has been saved.";

export interface ShiftNotice {
  /** Same shift, same end, same notice: shown once. */
  key: string;
  kind: "soon" | "ended";
  text: string;
}

/**
 * What to tell the member about the end of their scheduled shift, judged only
 * from the server's answer. `nowMs` is the server's clock, not the device's.
 * The extension has the same rule (dueShiftNotice in extension/sync-engine.js);
 * both are tested against the same cases.
 */
export function dueShiftNotice(state: AttendanceState, nowMs: number): ShiftNotice | null {
  const { session, autoClosed } = state;
  if (session?.endsAt) {
    const left = Date.parse(session.endsAt) - nowMs;
    if (left <= 0 || left > ENDING_SOON_MS) return null;
    const minutes = Math.ceil(left / 60_000);
    return {
      key: `${session.sessionId}:${session.endsAt}:soon`,
      kind: "soon",
      text: `Your shift ends in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
    };
  }
  if (!session && autoClosed) {
    return { key: `${autoClosed.sessionId}:ended`, kind: "ended", text: SHIFT_ENDED_TEXT };
  }
  return null;
}

const SEEN_KEY = "trackme-shift-notices";
const SEEN_MAX = 20;

/** True the first time this browser sees the notice, so reloads and other tabs stay quiet. */
export function claimNotice(key: string): boolean {
  try {
    const seen: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    const keys = Array.isArray(seen) ? seen : [];
    if (keys.includes(key)) return false;
    localStorage.setItem(SEEN_KEY, JSON.stringify([...keys, key].slice(-SEEN_MAX)));
  } catch {
    // No storage: better to say it twice than never.
  }
  return true;
}
