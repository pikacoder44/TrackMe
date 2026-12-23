export type AttendanceOperation =
  | "clock_in"
  | "clock_out"
  | "break_start"
  | "break_end";

/** Where a command came from. Informational: recorded in the audit trail. */
export type AttendanceSource = "dashboard" | "extension" | "api";

export interface AttendanceSession {
  sessionId: string;
  organizationId: string;
  status: "active" | "paused";
  startedAt: string;
  /** When the shift ends on its own (schedule or approved extension). Null: no scheduled end. */
  endsAt?: string | null;
  breakSeconds: number;
  /** Open longer than the warning threshold. Warning only, never closes anything. */
  stale: boolean;
}

export interface AttendanceState {
  state: "clocked_out" | "clocked_in" | "on_break";
  session: AttendanceSession | null;
  /** Set for a while after the schedule ended the last shift, so clients can say so once. */
  autoClosed?: { sessionId: string; endedAt: string } | null;
  /**
   * Per-user counter that only goes up, across shifts and through "no shift".
   * Apply a response only if it is newer than the one you hold (isNewerAttendance).
   */
  revision: number;
  /** Server time the state was read, to order two reads of the same revision. */
  asOf: string;
}

export interface CompletedShift {
  sessionId: string;
  timeEntryId: string;
  durationSeconds: number;
  breakSeconds: number;
  endedAt: string;
  flagReason: string | null;
}

export type AttendanceErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "invalid_request"
  | "no_open_session"
  | "session_mismatch"
  | "open_session_other_workspace"
  | "idempotency_conflict"
  | "idempotency_expired"
  | "invalid_project"
  | "own_entry"
  | "already_reviewed"
  | "reason_required"
  | "outside_shift"
  | "day_off"
  | "invalid_time"
  | "invalid_timezone"
  | "invalid_days"
  | "no_schedule"
  | "request_pending"
  | "request_closed"
  | "request_stale"
  | "own_request"
  | "extension_exists"
  | "not_later"
  | "shift_planned"
  | "extra_shift_exists"
  | "internal";

export type AttendanceResponse =
  | {
      ok: true;
      status: 200 | 201;
      operation: AttendanceOperation;
      outcome: "applied" | "noop";
      replayed: boolean;
      attendance: AttendanceState;
      completed?: CompletedShift;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 409 | 500;
      code: AttendanceErrorCode;
      message: string;
      /** Account state for 403, so clients can say "waiting for approval". */
      approvalStatus?: string;
      attendance?: AttendanceState;
    };
