import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTrackingAccess } from "@/lib/tracking-access";

interface IngestionEvent {
  idempotency_key?: string;
  timestamp?: string;
  is_active?: boolean;
  event_type?: string;
  window_title?: string | null;
  app_name?: string | null;
  payload?: Record<string, unknown>;
}

interface IngestionPayload {
  session_id?: string | null;
  organization_id?: string | null;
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

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();

    const access = await getTrackingAccess(supabase, request);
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

    let body: IngestionPayload;
    try {
      body = (await request.json()) as IngestionPayload;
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

    // Disallowed types are dropped, not failed: a 4xx would make the extension
    // queue retry the same event forever.
    const events = submitted.filter(
      (e) => e && typeof e === "object" && clientEventType(e) !== null,
    );
    const rejected = submitted.length - events.length;
    if (events.length === 0) {
      return NextResponse.json({
        status: "success",
        received: submitted.length,
        synced: 0,
        rejected,
        session_verified: false,
      });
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

    let verifiedSessionId: string | null = null;
    if (isValidUuid(session_id)) {
      const { data: ownSession } = await supabase
        .from("work_sessions")
        .select("id")
        .eq("id", session_id)
        .eq("user_id", user.id)
        .eq("organization_id", orgId)
        .maybeSingle();
      verifiedSessionId = ownSession?.id ?? null;
    }

    const safeSessionId = verifiedSessionId;

    const records = events.map((event) => {
      const idempotencyKey = isValidUuid(event.idempotency_key)
        ? event.idempotency_key
        : crypto.randomUUID();

      const isActive =
        typeof event.is_active === "boolean" ? event.is_active : true;
      const eventType = clientEventType(event) as string;

      const windowTitle =
        typeof event.window_title === "string" &&
        event.window_title.trim().length > 0
          ? event.window_title.trim()
          : "Active Window";

      const appName =
        typeof event.app_name === "string" && event.app_name.trim().length > 0
          ? event.app_name.trim()
          : "Web Browser";

      let recordedAt = new Date().toISOString();
      if (event.timestamp) {
        const parsed = new Date(event.timestamp);
        if (!isNaN(parsed.getTime())) {
          recordedAt = parsed.toISOString();
        }
      }

      return {
        organization_id: orgId,
        session_id: safeSessionId,
        user_id: user.id,
        idempotency_key: idempotencyKey,
        event_type: eventType,
        window_title: windowTitle,
        app_name: appName,
        payload:
          event.payload && typeof event.payload === "object"
            ? event.payload
            : { is_active: isActive },
        recorded_at: recordedAt,
      };
    });

    try {
      let { data, error } = await supabase
        .from("activity_events")
        .upsert(records, {
          onConflict: "idempotency_key",
          ignoreDuplicates: true,
        })
        .select("id");

      if (error && error.code === "23503" && safeSessionId) {
        const fallbackRecords = records.map((r) => ({
          ...r,
          session_id: null,
        }));
        const retryResult = await supabase
          .from("activity_events")
          .upsert(fallbackRecords, {
            onConflict: "idempotency_key",
            ignoreDuplicates: true,
          })
          .select("id");
        data = retryResult.data;
        error = retryResult.error;
      }

      if (
        error &&
        (error.code === "PGRST204" || error.message?.includes("column"))
      ) {
        const payloadOnlyRecords = records.map((r) => {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { app_name, window_title, ...rest } = r;
          return {
            ...rest,
            payload: {
              ...(typeof r.payload === "object" && r.payload !== null
                ? r.payload
                : {}),
              app_name: r.app_name,
              window_title: r.window_title,
            },
          };
        });
        const retryPayloadRes = await supabase
          .from("activity_events")
          .insert(payloadOnlyRecords)
          .select("id");
        data = retryPayloadRes.data;
        error = retryPayloadRes.error;
      }

      if (
        error &&
        (error.code === "42P10" || error.message?.includes("ON CONFLICT"))
      ) {
        const insertResult = await supabase
          .from("activity_events")
          .insert(records)
          .select("id");
        data = insertResult.data;
        error = insertResult.error;
      }

      if (error) {
        console.error("[SYNC_ERROR]", error);
        return NextResponse.json(
          {
            error: error.message || "Database error during event sync",
            code: error.code,
            details: error.details,
            hint: error.hint,
          },
          { status: 500 },
        );
      }

      return NextResponse.json({
        status: "success",
        received: submitted.length,
        synced: data?.length ?? events.length,
        rejected,
        // false means the session id was not one of the caller's own sessions
        session_verified: safeSessionId !== null,
      });
    } catch (insertErr: unknown) {
      console.error(
        "[SYNC_ERROR] Exception during Supabase insert:",
        insertErr,
      );
      const message =
        insertErr instanceof Error
          ? insertErr.message
          : "Database execution error";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  } catch (err: unknown) {
    console.error(
      "[SYNC_ERROR] Unhandled exception in /api/v1/events/sync:",
      err,
    );
    const message =
      err instanceof Error ? err.message : "Internal Server Error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
