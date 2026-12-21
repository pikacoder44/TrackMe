import type { AttendanceState } from "./types";

/**
 * Should `incoming` replace `held`? Never lets an older answer overwrite a
 * newer one, including "shift A" -> "no shift" -> "shift B".
 *
 * - Nothing held, or an answer without a revision (older server): accept.
 * - Higher revision wins; a lower one is stale.
 * - Same revision means the same shift state: take the later read (it has the
 *   fresher break time).
 *
 * The extension has the same rule in extension/sync-engine.js
 * (isNewerAttendance); both are tested against the same cases.
 */
export function isNewerAttendance(
  held: Pick<AttendanceState, "revision" | "asOf"> | null | undefined,
  incoming: Pick<AttendanceState, "revision" | "asOf"> | null | undefined,
): boolean {
  if (!incoming) return false;
  if (!held || typeof incoming.revision !== "number") return true;
  if (typeof held.revision !== "number") return true;
  if (incoming.revision !== held.revision) return incoming.revision > held.revision;
  return Date.parse(incoming.asOf) >= Date.parse(held.asOf);
}
