const UNREACHABLE_MESSAGE =
  "Database unreachable: Supabase project may be paused or offline. Check Supabase dashboard or network connection.";
const LOCAL_CONNECTION_REFUSED_MESSAGE =
  "Local database connection refused. Ensure local Supabase/Docker is running.";

const DATABASE_MESSAGE = "Something went wrong. Please try again.";

type ErrorRecord = Record<string, unknown>;

function isRecord(value: unknown): value is ErrorRecord {
  return typeof value === "object" && value !== null;
}

function getErrorChain(error: unknown): ErrorRecord[] {
  const chain: ErrorRecord[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;

  while (isRecord(current) && !seen.has(current)) {
    chain.push(current);
    seen.add(current);
    current = current.cause;
  }

  return chain;
}

/** Safe to show anyone. Says nothing about the details they entered. */
export const SERVICE_UNAVAILABLE_MESSAGE =
  "We can't reach the service right now. Please try again in a moment.";

/** No definite answer came back (network, timeout, 5xx), so the request itself was never judged. */
export function isServiceFailure(error: unknown): boolean {
  return getErrorChain(error).some(
    (item) =>
      item.name === "AuthRetryableFetchError" ||
      Number(item.status) >= 500 ||
      (typeof item.message === "string" &&
        /fetch failed|ECONNREFUSED|ENOTFOUND|timeout/i.test(item.message)),
  );
}

export function formatSupabaseError(error: unknown): string {
  const chain = getErrorChain(error);
  const details = chain
    .flatMap((item) => [
      typeof item.message === "string" ? item.message : "",
      typeof item.code === "string" ? item.code : "",
      typeof item.status === "number" || typeof item.status === "string"
        ? String(item.status)
        : "",
      typeof item.statusCode === "number" || typeof item.statusCode === "string"
        ? String(item.statusCode)
        : "",
    ])
    .join(" ");

  if (/ECONNREFUSED/i.test(details)) {
    return LOCAL_CONNECTION_REFUSED_MESSAGE;
  }

  if (
    /fetch failed|ENOTFOUND|UND_ERR_CONNECT_TIMEOUT|\b503\b|\b540\b|timeout/i.test(
      details,
    )
  ) {
    return UNREACHABLE_MESSAGE;
  }

  // A Postgres or PostgREST code means the text names tables and rules. Log it, show none of it.
  if (chain.some((item) => typeof item.code === "string" && /^(PGRST\d+|[0-9A-Z]{5})$/.test(item.code))) {
    console.error("[database]", details);
    return DATABASE_MESSAGE;
  }

  for (const item of [...chain].reverse()) {
    if (typeof item.message === "string" && item.message.trim()) {
      return item.message.trim();
    }
  }

  return error instanceof Error ? error.message : "Unexpected Supabase error.";
}
