import type { AttendanceOperation } from "./types";

/**
 * One idempotency key per intentional action, reused only for retries of that
 * same action.
 *
 *  - First click of an action: new key.
 *  - The outcome is unknown (network failure, timeout, server error): the next
 *    click on the same action is a retry, so it keeps the key. If the first
 *    attempt did reach the server, the server replays its result.
 *  - The server answered (confirmed or refused): the action is finished, so
 *    the next click is a new action with a new key.
 */
export type ActionOutcome = "confirmed" | "refused" | "unknown";

export function createActionKeys(newKey: () => string = () => crypto.randomUUID()) {
  const open = new Map<string, string>();
  const id = (operation: AttendanceOperation, sessionId?: string | null) =>
    `${operation}:${sessionId ?? ""}`;
  return {
    /** Key to send for this click. */
    keyFor(operation: AttendanceOperation, sessionId?: string | null): string {
      const k = id(operation, sessionId);
      let key = open.get(k);
      if (!key) {
        key = newKey();
        open.set(k, key);
      }
      return key;
    },
    /** Call when the attempt ends. */
    settle(operation: AttendanceOperation, outcome: ActionOutcome, sessionId?: string | null) {
      if (outcome !== "unknown") open.delete(id(operation, sessionId));
    },
  };
}

/** Whether a failed result leaves the outcome unknown (so a retry reuses the key). */
export function outcomeOf(result: { error?: string; code?: string } | undefined): ActionOutcome {
  if (!result?.error) return "confirmed";
  return result.code === "internal" ? "unknown" : "refused";
}
