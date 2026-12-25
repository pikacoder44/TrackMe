import { formatSupabaseError } from "@/lib/supabase/error-utils";

export const dynamic = "force-dynamic";

function healthResponse(
  body: { status: "ok" } | { status: "down"; reason: string },
  status: number,
) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function attendanceReady(supabaseUrl: string, anonKey: string) {
  try {
    const res = await fetch(
      `${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/attendance_ready`,
      {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          "Content-Type": "application/json",
        },
        body: "{}",
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!res.ok) {
      console.error("[health] attendance readiness check failed", res.status);
      return false;
    }
    return (await res.json()) === true;
  } catch {
    console.error("[health] attendance readiness check unreachable");
    return false;
  }
}

export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !anonKey) {
    return healthResponse(
      { status: "down", reason: "Supabase URL or anon key is not configured." },
      503,
    );
  }

  try {
    // The new app needs migration 00020. Say only yes or no: no database detail.
    const [response, ready] = await Promise.all([
      fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/health`, {
        headers: { apikey: anonKey },
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      }),
      attendanceReady(supabaseUrl, anonKey),
    ]);

    if (!response.ok) {
      const responseText = await response.text();
      let message = responseText;
      try {
        const body: unknown = JSON.parse(responseText);
        if (
          typeof body === "object" &&
          body !== null &&
          "message" in body &&
          typeof body.message === "string"
        ) {
          message = body.message;
        }
      } catch {
        // Keep the response text when Supabase does not return JSON.
      }

      const reason = formatSupabaseError({ status: response.status, message });
      return healthResponse({ status: "down", reason }, 503);
    }

    if (!ready) {
      return healthResponse(
        { status: "down", reason: "Attendance service is not ready." },
        503,
      );
    }

    return healthResponse({ status: "ok" }, 200);
  } catch (error: unknown) {
    console.error("SUPABASE HEALTH CHECK ERROR:", error, {
      cause: error instanceof Error ? error.cause : undefined,
    });
    return healthResponse(
      { status: "down", reason: formatSupabaseError(error) },
      503,
    );
  }
}
