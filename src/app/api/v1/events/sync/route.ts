import { NextResponse, type NextRequest } from "next/server";
import { extensionCaller } from "@/lib/extension-token";
import { getTrackingAccess } from "@/lib/tracking-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { RATE_LIMITS, rateKey, withinRateLimits } from "@/lib/rate-limit";
import { managesWorkspace } from "@/lib/manager-work";
import { scrubTitle } from "@/lib/page-title";
import { clockOffset, duringWork } from "@/lib/activity-window";

interface IngestionEvent {
  idempotency_key?: string;
  timestamp?: string;
  is_active?: boolean;
  event_type?: string;
  window_title?: string | null;
  app_name?: string | null;
  payload?: Record<string, unknown>;
  /** The account the extension recorded it under. Only ever used to refuse. */
  user_id?: string;
}

interface IngestionPayload {
  session_id?: string | null;
  organization_id?: string | null;
  /** The sender's clock at upload time, to cancel out a clock that is wrong. */
  sent_at?: string;
  events?: IngestionEvent[];
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val: unknown): val is string {
  return typeof val === "string" && UUID_REGEX.test(val.trim());
}

// Only activity ticks come from clients. Attendance events (break_start and
// break_end) are written by the attendance functions alone.
const CLIENT_EVENT_TYPES = new Set(["active_tick", "idle_tick"]);

function clientEventType(event: { event_type?: unknown; is_active?: unknown }) {
  if (event.event_type === undefined || event.event_type === null || event.event_type === "") {
    return event.is_active === false ? "idle_tick" : "active_tick";
  }
  return typeof event.event_type === "string" && CLIENT_EVENT_TYPES.has(event.event_type)
    ? event.event_type
    : null;
}

// Limits. The database policy (migration 00025) enforces the payload, title and
// app-name caps and a looser timestamp window; keep these at or below it.
export const MAX_EVENTS_PER_BATCH = 200;
// Hard request-body limit. Older extension builds send tab addresses unclipped:
// 2 MB is about 40 KB per event in a full 50-event batch. Never raise without
// checking the host limit (Vercel: 4.5 MB).
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_PAYLOAD_BYTES = 4096;
const MAX_TITLE_CHARS = 500;
const MAX_APP_CHARS = 200;
const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

const SYNC_FAILED = "Could not sync activity. Please try again.";

interface ValidEvent {
  idempotency_key: string;
  event_type: string;
  window_title: string;
  app_name: string;
  payload: Record<string, unknown>;
  recorded_at: string;
}

type Db = Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>;

/**
 * Insert events once. A retried batch trips the unique key (23505); then each event
 * is inserted on its own and only the duplicates are skipped, so a retry stores
 * what was missing and nothing twice.
 * shortcut: one insert per event on that retry path (batches are at most 200);
 * upgrade by making the unique index non-partial and using upsert.
 */
async function storeEvents(
  supabase: Db,
  records: Record<string, unknown>[],
): Promise<{ count: number; error?: unknown }> {
  const all = await supabase.from("activity_events").insert(records).select("id");
  if (!all.error) return { count: all.data?.length ?? records.length };
  if (all.error.code !== "23505") return { count: 0, error: all.error };
  let count = 0;
  for (const record of records) {
    const one = await supabase.from("activity_events").insert(record).select("id");
    if (!one.error) count++;
    else if (one.error.code !== "23505") return { count, error: one.error };
  }
  return { count };
}

function text(value: unknown, fallback: string, max: number): string {
  // Cut long input first, so the address rule never runs over megabytes.
  return typeof value === "string" && value.trim() ? scrubTitle(value.slice(0, 8192)).slice(0, max) : fallback;
}

/** Host name only: no scheme, path, query, fragment, port or credentials. */
function hostOnly(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > 4096) return null;
  const raw = value.trim();
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `http://${raw}`).hostname;
    return host && host.length <= 253 ? host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * What is kept of a tick's payload: the site's host name, the reason and the
 * active flag, nothing else. Page addresses (paths, query strings, tokens) are
 * never stored, even when an older extension build sends them; the host name is
 * taken from the address when no domain came with it.
 */
function cleanPayload(raw: Record<string, unknown>, isActive: boolean): Record<string, unknown> {
  const domain = hostOnly(raw.domain) ?? hostOnly(raw.url);
  return {
    ...(domain ? { domain } : {}),
    ...(typeof raw.reason === "string" ? { reason: raw.reason.slice(0, 40) } : {}),
    is_active: isActive,
  };
}

/**
 * One event, or null to drop it. Dropped: another account's event, wrong type,
 * no valid idempotency key (a retry could not be deduplicated), oversized
 * payload, or a timestamp that is unparseable or more than a day from the
 * server clock.
 */
function validateEvent(event: IngestionEvent | null, serverNow: number, userId: string): ValidEvent | null {
  if (!event || typeof event !== "object") return null;
  if (event.user_id !== undefined && event.user_id !== userId) return null;
  const eventType = clientEventType(event);
  if (!eventType || !isValidUuid(event.idempotency_key)) return null;

  let recordedAt = serverNow;
  if (event.timestamp !== undefined && event.timestamp !== null) {
    recordedAt = typeof event.timestamp === "string" ? Date.parse(event.timestamp) : NaN;
    if (!Number.isFinite(recordedAt) || Math.abs(recordedAt - serverNow) > MAX_CLOCK_SKEW_MS) {
      return null;
    }
  }

  const isActive = typeof event.is_active === "boolean" ? event.is_active : true;
  const payload = cleanPayload(
    event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? event.payload
      : {},
    isActive,
  );

  return {
    idempotency_key: event.idempotency_key.trim(),
    event_type: eventType,
    window_title: text(event.window_title, "Active Window", MAX_TITLE_CHARS),
    app_name: text(event.app_name, "Web Browser", MAX_APP_CHARS),
    payload,
    recorded_at: new Date(recordedAt).toISOString(),
  };
}

/**
 * The body as text, or null when it is larger than `max` bytes. Bytes are
 * counted as they arrive and the stream is cancelled at the limit, so an
 * oversized or endless body is never held in memory. Content-Length is only
 * a hint and is not trusted here.
 */
async function readLimited(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A declared size the client claims, or null when missing or not a plain number. */
function declaredLength(request: Request): number | null {
  const v = request.headers.get("content-length");
  return v !== null && /^\d{1,15}$/.test(v.trim()) ? Number(v) : null;
}

const tooLarge = (error: string) => NextResponse.json({ error }, { status: 413 });

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(request: NextRequest) {
  try {
    // Cheap refusal first: nothing (no sign-in check, no counter, no database)
    // runs for a request that says it is too big. A missing or false header
    // is caught by the byte count below.
    const declared = declaredLength(request);
    if (declared !== null && declared > MAX_BODY_BYTES) return tooLarge("Request is too large.");

    const caller = await extensionCaller(request);
    const { supabase } = caller;

    const access = await getTrackingAccess(supabase, caller.request);
    if (!access.ok) {
      return NextResponse.json(
        {
          error: access.httpStatus === 401 ? "Unauthorized" : "Forbidden",
          status: access.decision.status,
        },
        { status: access.httpStatus },
      );
    }
    const { user } = access;

    // Per person, always. Every outcome except "ok" refuses the request:
    // no service role, counter errors and timeouts, and a database without the
    // counter (migration 00024) all answer 503, which the extension retries.
    const limit = await withinRateLimits(createAdminClient(), [
      { key: rateKey("events:user", user.id), ...RATE_LIMITS.eventSyncPerUser },
    ]);
    if (!limit.allowed || limit.status !== "ok") {
      const limited = limit.status === "limited";
      return NextResponse.json(
        {
          error: limited
            ? "Too many requests. Please wait a moment."
            : "Activity sync is temporarily unavailable.",
        },
        {
          status: limited ? 429 : 503,
          headers: { "Retry-After": String(limited ? Math.max(1, limit.retryAfterSeconds) : 30) },
        },
      );
    }

    const raw = await readLimited(request, MAX_BODY_BYTES);
    if (raw === null) return tooLarge("Request is too large.");

    let body: IngestionPayload;
    try {
      body = JSON.parse(raw) as IngestionPayload;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body. Please provide a valid JSON payload." },
        { status: 400 },
      );
    }

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid request body: expected JSON object." },
        { status: 400 },
      );
    }

    const { session_id, organization_id, events: submitted } = body;

    if (!Array.isArray(submitted)) {
      return NextResponse.json(
        { error: 'Invalid payload: "events" must be an array.' },
        { status: 400 },
      );
    }

    if (submitted.length === 0) {
      return NextResponse.json({ message: "No events to sync", count: 0 });
    }
    if (submitted.length > MAX_EVENTS_PER_BATCH) {
      return tooLarge(`Send at most ${MAX_EVENTS_PER_BATCH} events at a time.`);
    }

    // The organization always comes from the verified membership. A client
    // claiming a different one is rejected rather than silently trusted.
    const orgId = access.organizationId;
    if (
      typeof organization_id === "string" &&
      organization_id.trim() &&
      organization_id.trim().toLowerCase() !== orgId.toLowerCase()
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Invalid events are dropped, not failed: a 4xx would make the extension
    // queue retry the same event forever.
    const serverNow = Date.now();
    let valid: ValidEvent[] = [];
    for (const e of submitted) {
      const v = validateEvent(e, serverNow, user.id);
      if (v) valid.push(v);
    }
    let rejected = submitted.length - valid.length;
    if (valid.length === 0) {
      return NextResponse.json({
        status: "success",
        received: submitted.length,
        synced: 0,
        rejected,
        session_verified: false,
      });
    }

    // A manager's shift runs in the team selected at clock-in, which need not be
    // their first one. Activity is stored in the shift's team, or not at all:
    // another team's managers must never see it.
    let shiftOrgId = orgId;
    if (access.role === "manager" && isValidUuid(session_id)) {
      const { data: shift, error } = await supabase
        .from("work_sessions")
        .select("organization_id")
        .eq("id", session_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error; // 500: the extension keeps the events and retries
      if (shift && shift.organization_id !== orgId) {
        if (!(await managesWorkspace(supabase, user.id, shift.organization_id))) {
          // No longer their team. 200, so the queue does not retry forever.
          return NextResponse.json({
            status: "success",
            received: submitted.length,
            synced: 0,
            rejected: submitted.length,
            session_verified: false,
          });
        }
        shiftOrgId = shift.organization_id;
      }
    }

    let verifiedSessionId: string | null = null;
    let endedAt: string | null = null;
    if (isValidUuid(session_id)) {
      const { data: ownSession, error } = await supabase
        .from("work_sessions")
        .select("id, ended_at")
        .eq("id", session_id)
        .eq("user_id", user.id)
        .eq("organization_id", shiftOrgId)
        .maybeSingle();
      if (error) throw error; // 500: the extension keeps the events and retries
      verifiedSessionId = ownSession?.id ?? null;
      endedAt = ownSession?.ended_at ?? null;
      // Someone else's shift: on a shared browser, an older extension sends what the
      // last person left behind. It is never filed under the person connected now.
      // 200, so the queue does not retry forever.
      if (!verifiedSessionId) {
        return NextResponse.json({
          status: "success",
          received: submitted.length,
          synced: 0,
          rejected: submitted.length,
          session_verified: false,
        });
      }
    }

    // The extension notices a break or clock-out up to half a minute late, or much
    // later when offline. What it recorded meanwhile is not work and is not kept.
    if (verifiedSessionId) {
      const { data: breaks, error } = await supabase
        .from("activity_events")
        .select("event_type, recorded_at")
        .eq("session_id", verifiedSessionId)
        .in("event_type", ["break_start", "break_end"])
        .order("recorded_at", { ascending: true });
      if (error) throw error; // 500: the extension keeps the events and retries
      const offset = clockOffset(body.sent_at, serverNow, MAX_CLOCK_SKEW_MS);
      valid = valid.filter((v) => duringWork(Date.parse(v.recorded_at) + offset, endedAt, breaks ?? []));
      rejected = submitted.length - valid.length;
      if (valid.length === 0) {
        return NextResponse.json({
          status: "success",
          received: submitted.length,
          synced: 0,
          rejected,
          session_verified: true,
        });
      }
    }

    const records = valid.map((v) => ({
      ...v,
      organization_id: shiftOrgId,
      session_id: verifiedSessionId,
      user_id: user.id,
    }));

    // Not an upsert: the unique index on idempotency_key is partial (WHERE key IS NOT NULL),
    // and ON CONFLICT (idempotency_key) cannot use a partial index, so every upsert failed.
    const stored = await storeEvents(supabase, records);
    if (stored.error) {
      console.error("[SYNC_ERROR]", stored.error);
      return NextResponse.json({ error: SYNC_FAILED }, { status: 500 });
    }

    return NextResponse.json({
      status: "success",
      received: submitted.length,
      synced: stored.count,
      rejected,
      // false means the session id was not one of the caller's own sessions
      session_verified: verifiedSessionId !== null,
    });
  } catch (err: unknown) {
    console.error("[SYNC_ERROR] Unhandled exception in /api/v1/events/sync:", err);
    return NextResponse.json({ error: SYNC_FAILED }, { status: 500 });
  }
}
