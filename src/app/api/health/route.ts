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
    const response = await fetch(
      `${supabaseUrl.replace(/\/$/, "")}/auth/v1/health`,
      {
        headers: { apikey: anonKey },
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      },
    );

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
