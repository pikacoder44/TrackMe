const UNREACHABLE_MESSAGE =
  "Database unreachable: Supabase project may be paused or offline. Check Supabase dashboard or network connection.";
const LOCAL_CONNECTION_REFUSED_MESSAGE =
  "Local database connection refused. Ensure local Supabase/Docker is running.";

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

  for (const item of [...chain].reverse()) {
    if (typeof item.message === "string" && item.message.trim()) {
      return item.message.trim();
    }
  }

  return error instanceof Error ? error.message : "Unexpected Supabase error.";
}
