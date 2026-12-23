import type { SupabaseClient, User } from "@supabase/supabase-js";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { decideTracking, getRequestUser } from "@/lib/tracking-access";
import type {
  AttendanceErrorCode,
  AttendanceOperation,
  AttendanceResponse,
  AttendanceSource,
  AttendanceState,
  CompletedShift,
} from "./types";

/**
 * The one attendance service. Dashboard Server Actions and the extension's
 * /api/v1/sessions/* routes are thin adapters over it. It holds no transition
 * rules: those live in the database functions (see migration 00020), which are
 * the authority for approval, workspace membership, sessions, breaks and time
 * entries. This layer finds the caller, passes the request through, and turns
 * the database's answer into one response shape and plain-language errors.
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NOTES = 1000;

export interface AttendanceContext {
  user: User;
  /**
   * Workspace taken from the verified account (never from the request). It is
   * a candidate only: the database re-checks approval and membership.
   */
  organizationId: string | null;
  /** Account status for messages (pending, rejected, ...). Not authorization. */
  trackStatus: string;
  /** Account role, for choosing which of a manager's teams to use. Not authorization. */
  role?: string;
}

/**
 * Identify the caller. Cookie sessions (dashboard) and bearer tokens
 * (extension) resolve to the same user. Denied accounts still get a context so
 * the database can record the attempt.
 */
export async function resolveAttendanceContext(
  supabase: SupabaseClient,
  request: Request | null,
): Promise<AttendanceContext | null> {
  const user = request
    ? await getRequestUser(supabase, request)
    : (await supabase.auth.getUser()).data.user;
  if (!user) return null;
  const roleData = await resolveUserSystemRole(supabase, user);
  const decision = decideTracking(roleData);
  return {
    user,
    organizationId: roleData.organizationId,
    trackStatus: decision.status,
    role: roleData.role,
  };
}

/** The source recorded for an API call: a bearer token means the extension. */
export function sourceForRequest(request: Request): AttendanceSource {
  return /^Bearer\s+\S/i.test(request.headers.get("authorization") || "")
    ? "extension"
    : "api";
}

const MESSAGES: Record<AttendanceErrorCode, string> = {
  unauthenticated: "Please sign in again.",
  forbidden: "You can't track time in this workspace.",
  invalid_request: "That request wasn't valid.",
  no_open_session: "You're not clocked in.",
  session_mismatch: "That shift is no longer open.",
  open_session_other_workspace: "You're clocked in to another workspace.",
  idempotency_conflict: "That request was already used for something else. Try again.",
  idempotency_expired: "That request is too old to repeat. Refresh and try again.",
  invalid_project: "Choose a valid project.",
  own_entry: "You can't review your own time.",
  already_reviewed: "This entry was already reviewed.",
  reason_required: "Add a short reason.",
  outside_shift: "Your team's shift isn't open right now. Ask your manager if you need extra time.",
  day_off: "You have no shift planned today. Ask your manager to approve one.",
  invalid_time: "Choose a valid time.",
  invalid_timezone: "Choose a valid timezone.",
  invalid_days: "Check the working days and times.",
  no_schedule: "Turn on the shift schedule first.",
  request_pending: "A schedule change is already waiting. Withdraw or reject it first.",
  request_closed: "This request was already decided.",
  request_stale: "The schedule changed since this was requested. Send it again.",
  own_request: "Someone else has to approve your request.",
  extension_exists: "This member already has extra time. Cancel it first.",
  not_later: "Choose a time after the current end of the shift.",
  shift_planned: "A shift is already planned then. Choose another time, or add extra time to that shift.",
  extra_shift_exists: "This member already has an extra shift then.",
  internal: "Could not update your shift. Try again.",
};

const STATUS: Record<AttendanceErrorCode, 400 | 401 | 403 | 409 | 500> = {
  unauthenticated: 401,
  forbidden: 403,
  invalid_request: 400,
  no_open_session: 409,
  session_mismatch: 409,
  open_session_other_workspace: 409,
  idempotency_conflict: 409,
  idempotency_expired: 409,
  invalid_project: 400,
  own_entry: 403,
  already_reviewed: 409,
  reason_required: 400,
  outside_shift: 409,
  day_off: 409,
  invalid_time: 400,
  invalid_timezone: 400,
  invalid_days: 400,
  no_schedule: 409,
  request_pending: 409,
  request_closed: 409,
  request_stale: 409,
  own_request: 403,
  extension_exists: 409,
  not_later: 400,
  shift_planned: 409,
  extra_shift_exists: 409,
  internal: 500,
};

export function attendanceMessage(
  code: AttendanceErrorCode,
  trackStatus?: string,
): string {
  if (code === "forbidden") {
    if (trackStatus === "pending") return "Your account is waiting for manager approval.";
    if (trackStatus === "rejected") return "Your request was not approved.";
  }
  return MESSAGES[code];
}

export function failure(
  code: AttendanceErrorCode,
  extra: { trackStatus?: string; attendance?: AttendanceState } = {},
): Extract<AttendanceResponse, { ok: false }> {
  return {
    ok: false,
    status: STATUS[code],
    code,
    message: attendanceMessage(code, extra.trackStatus),
    ...(code === "forbidden" && extra.trackStatus
      ? { approvalStatus: extra.trackStatus }
      : {}),
    ...(extra.attendance ? { attendance: extra.attendance } : {}),
  };
}

type RpcError = { code?: string; message?: string } | null;

/** Map a database error (raised, not returned) to a response. */
function fromRpcError(error: NonNullable<RpcError>): Extract<AttendanceResponse, { ok: false }> {
  if (error.code === "28000") return failure("unauthenticated");
  if (error.code === "42501") return failure("forbidden");
  if (error.code === "22023") return failure("invalid_request");
  console.error("[attendance] database error", error.code, error.message);
  return failure("internal");
}

export interface CommandInput {
  operation: AttendanceOperation;
  source: AttendanceSource;
  /** Required to address a specific shift; makes late retries safe. */
  sessionId?: string | null;
  /** Reuse the same key for every retry of one user action. */
  idempotencyKey?: string | null;
  projectId?: string | null;
  notes?: string | null;
}

export async function runAttendanceCommand(
  supabase: SupabaseClient,
  ctx: AttendanceContext,
  input: CommandInput,
): Promise<AttendanceResponse> {
  const { sessionId, idempotencyKey, projectId } = input;
  const notes = input.notes?.trim() || null;
  if (
    (sessionId != null && !UUID.test(sessionId)) ||
    (idempotencyKey != null && !UUID.test(idempotencyKey)) ||
    (projectId != null && !UUID.test(projectId)) ||
    (notes != null && notes.length > MAX_NOTES)
  ) {
    return failure("invalid_request");
  }

  const { data, error } = await supabase.rpc("attendance_command", {
    p_operation: input.operation,
    p_organization_id: ctx.organizationId,
    p_session_id: sessionId ?? null,
    p_idempotency_key: idempotencyKey ?? null,
    p_source: input.source,
    p_project_id: projectId ?? null,
    p_notes: notes,
  });
  if (error) return fromRpcError(error);
  return fromResult(data, ctx, input.operation);
}

/** Canonical state, for GET /sessions/current and reconciliation. */
export async function getAttendance(
  supabase: SupabaseClient,
  ctx: AttendanceContext,
): Promise<AttendanceResponse> {
  const { data, error } = await supabase.rpc("attendance_current", {
    p_organization_id: ctx.organizationId,
  });
  if (error) return fromRpcError(error);
  return fromResult(data, ctx, null);
}

function fromResult(
  data: unknown,
  ctx: AttendanceContext,
  operation: AttendanceOperation | null,
): AttendanceResponse {
  const r = data as {
    ok?: boolean;
    code?: AttendanceErrorCode;
    operation?: AttendanceOperation;
    outcome?: "applied" | "noop";
    replayed?: boolean;
    attendance?: AttendanceState;
    completed?: CompletedShift;
  } & Record<string, unknown>;
  if (!r || typeof r !== "object" || typeof r.ok !== "boolean") {
    return failure("internal");
  }
  if (!r.ok) {
    const code = (r.code && r.code in MESSAGES ? r.code : "internal") as AttendanceErrorCode;
    return failure(code, { trackStatus: ctx.trackStatus, attendance: r.attendance });
  }
  const outcome = r.outcome ?? "noop";
  return {
    ok: true,
    status: operation === "clock_in" && outcome === "applied" && !r.replayed ? 201 : 200,
    operation: (r.operation ?? operation ?? "clock_in") as AttendanceOperation,
    outcome,
    replayed: r.replayed === true,
    attendance: r.attendance as AttendanceState,
    ...(r.completed ? { completed: r.completed } : {}),
  };
}
