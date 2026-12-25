import { createHash } from "node:crypto";
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";

export const RATE_LIMITS = {
  loginPerIp: { limit: 30, windowSeconds: 900 },
  loginPerIdentifier: { limit: 10, windowSeconds: 900 },
  registerPerIp: { limit: 10, windowSeconds: 3600 },
  teamCodePerIp: { limit: 15, windowSeconds: 900 },
  regenerateTeamCode: { limit: 10, windowSeconds: 3600 },
  pairingPerIp: { limit: 20, windowSeconds: 900 },
  // Browser sign-in for the extension: approvals per person, code exchanges per address.
  extensionAuthorizePerUser: { limit: 10, windowSeconds: 900 },
  extensionTokenPerIp: { limit: 30, windowSeconds: 900 },
  // Automatic connection: one per sign-in on a browser with the extension.
  extensionGrantPerUser: { limit: 20, windowSeconds: 900 },
  inviteAnswerPerUser: { limit: 30, windowSeconds: 3600 },
  invitePerManager: { limit: 30, windowSeconds: 3600 },
  // The extension sends 50 events per request; 120 a minute covers a long offline backlog.
  eventSyncPerUser: { limit: 120, windowSeconds: 60 },
} as const;

export const RATE_LIMIT_MESSAGE = "Too many attempts. Please wait a few minutes and try again.";

/** Keys never hold raw emails, usernames, codes or addresses. */
export function rateKey(scope: string, value: string) {
  return `${scope}:${createHash("sha256").update(value.trim().toLowerCase()).digest("hex").slice(0, 32)}`;
}

export const RATE_LIMIT_UNAVAILABLE_MESSAGE =
  "This service is temporarily unavailable. Please try again shortly.";

type HeaderGetter = (name: string) => string | null;

/**
 * Picks the caller's address without trusting what the caller sends.
 *
 * - TRUSTED_IP_HEADER (e.g. "cf-connecting-ip"): a single header that YOUR proxy
 *   always overwrites. Use it when the host documents one.
 * - Otherwise x-forwarded-for is read from the RIGHT: every trusted proxy appends
 *   the address it saw, so the entry TRUSTED_PROXY_HOPS from the end (default 1,
 *   a single proxy such as Vercel or one load balancer) is the real client. Anything
 *   a client puts on the left is ignored.
 * - No usable header: one shared "unknown" bucket (strict, never skipped).
 */
export function parseClientIp(
  get: HeaderGetter,
  env: Record<string, string | undefined> = process.env,
): string {
  const IP = /^[0-9a-fA-F:.]{3,45}$/;
  const named = env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (named) {
    const v = get(named)?.trim();
    return v && IP.test(v) ? v : "unknown";
  }
  const hops = Math.max(1, Number.parseInt(env.TRUSTED_PROXY_HOPS ?? "1", 10) || 1);
  const parts = (get("x-forwarded-for") ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const v = parts[parts.length - hops];
  return v && IP.test(v) ? v : "unknown";
}

export async function clientIp() {
  const h = await headers();
  return parseClientIp((n) => h.get(n));
}

/**
 * A per-address check. When no trustworthy address is available the shared
 * "unknown" bucket gets 10x the limit: still a brake on floods, but a proxy
 * misconfiguration cannot lock every real user out.
 */
export async function ipCheck(
  scope: string,
  spec: { limit: number; windowSeconds: number },
) {
  const ip = await clientIp();
  if (ip === "unknown") console.error("RATE LIMIT: no trusted client address (see TRUSTED_IP_HEADER)");
  return {
    key: rateKey(`${scope}:ip`, ip),
    limit: ip === "unknown" ? spec.limit * 10 : spec.limit,
    windowSeconds: spec.windowSeconds,
  };
}

export type RateLimitStatus = "ok" | "limited" | "unavailable" | "not_migrated" | "no_service_role";
export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  status: RateLimitStatus;
}

/** The text to show when a result is not allowed. */
export function rateLimitMessage(r: RateLimitResult) {
  return r.status === "limited" ? RATE_LIMIT_MESSAGE : RATE_LIMIT_UNAVAILABLE_MESSAGE;
}

const MISSING = new Set(["PGRST202", "42883", "42P01", "PGRST205"]);

/**
 * Counts one attempt per key and says whether the caller may proceed.
 *
 * Failure strategy (deliberate):
 *  - over the limit                       -> denied
 *  - counter errors, times out or throws  -> DENIED (fail closed): an attacker
 *    must not gain unlimited guesses by breaking the counter
 *  - migration 00024 not applied yet      -> allowed, logged (rollout window only)
 *  - no service role key                  -> denied, except where the caller
 *    opts in (email login and invitation answers, which Supabase Auth or the
 *    database already protect and which must not lock everyone out on a
 *    misconfigured environment)
 */
export async function withinRateLimits(
  admin: SupabaseClient | null,
  checks: { key: string; limit: number; windowSeconds: number }[],
  opts: { allowWithoutServiceRole?: boolean } = {},
): Promise<RateLimitResult> {
  if (!admin) {
    console.error("RATE LIMIT UNAVAILABLE: no service role client");
    return {
      allowed: !!opts.allowWithoutServiceRole,
      retryAfterSeconds: 0,
      status: "no_service_role",
    };
  }
  let limited = false;
  let retry = 0;
  let status: RateLimitStatus = "ok";
  // Every key is counted at the same time; the answers are read in order below.
  const hits = checks.map((c) =>
    Promise.race([
      admin.rpc("rate_limit_hit", {
        p_key: c.key,
        p_limit: c.limit,
        p_window_seconds: c.windowSeconds,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("rate limit timeout")), 3000),
      ),
    ]),
  );
  for (const hit of await Promise.allSettled(hits)) {
    try {
      if (hit.status === "rejected") throw hit.reason;
      const { data, error } = hit.value;
      if (error || !data) {
        if (error?.code && MISSING.has(error.code)) {
          console.error("RATE LIMIT NOT ACTIVE: apply migration 00024");
          if (status === "ok") status = "not_migrated";
          continue;
        }
        console.error("RATE LIMIT ERROR:", error?.code ?? "no data");
        return { allowed: false, retryAfterSeconds: 0, status: "unavailable" };
      }
      if (!data.allowed) {
        limited = true;
        retry = Math.max(retry, Number(data.retry_after_seconds) || 0);
      }
    } catch (e) {
      console.error("RATE LIMIT ERROR:", e instanceof Error ? e.message : "unknown");
      return { allowed: false, retryAfterSeconds: 0, status: "unavailable" };
    }
  }
  if (limited) return { allowed: false, retryAfterSeconds: retry, status: "limited" };
  return { allowed: true, retryAfterSeconds: 0, status };
}
