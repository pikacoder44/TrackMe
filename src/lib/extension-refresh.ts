/**
 * What a failed Supabase refresh means for the extension.
 *  invalid    the refresh token is unknown, used up, expired or revoked: the
 *             extension must be paired again (HTTP 401).
 *  transient  Supabase or the network had a problem, or the rate limit hit:
 *             the extension keeps its token and retries (HTTP 503).
 */
export type RefreshFailure = "invalid" | "transient";

// Answers that say "this token is not valid": bad request, unauthorized,
// forbidden, not found, unprocessable. Everything else is not the token's fault.
const DEFINITIVE = new Set([400, 401, 403, 404, 422]);

export function classifyRefreshError(error: unknown): RefreshFailure {
  const e = error as { name?: string; status?: number } | null | undefined;
  if (!e || e.name === "AuthRetryableFetchError") return "transient";
  return typeof e.status === "number" && DEFINITIVE.has(e.status) ? "invalid" : "transient";
}
