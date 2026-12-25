import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthApiError, AuthRetryableFetchError, AuthUnknownError } from "@supabase/supabase-js";

const h = vi.hoisted(() => ({ answer: (() => ({ data: {}, error: null })) as () => unknown, calls: [] as unknown[] }));
vi.mock("@supabase/supabase-js", async (orig) => ({
  ...(await orig<typeof import("@supabase/supabase-js")>()),
  createClient: () => ({
    auth: {
      refreshSession: async (arg: unknown) => {
        h.calls.push(arg);
        const a = h.answer();
        if (a instanceof Error) throw a;
        return a;
      },
    },
  }),
}));

import { POST } from "@/app/api/v1/extension/refresh/route";
import { classifyRefreshError } from "@/lib/extension-refresh";
import { openToken } from "@/lib/extension-token";

const post = (body: unknown) =>
  POST(new Request("http://x/api/v1/extension/refresh", { method: "POST", body: JSON.stringify(body) }));
const TOKEN = "a-valid-looking-refresh-token";

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  h.calls = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/v1/extension/refresh", () => {
  it("200 with the complete new session", async () => {
    h.answer = () => ({
      data: { session: { access_token: "at", refresh_token: "rt", expires_at: 1_800_000_000 } },
      error: null,
    });
    const res = await post({ refreshToken: TOKEN });
    expect(res.status).toBe(200);
    const sealed = await res.json();
    expect(openToken("access", sealed.accessToken)).toBe("at");
    expect(openToken("refresh", sealed.refreshToken)).toBe("rt");
    expect(sealed.expiresAt).toBe(1_800_000_000);
    expect(h.calls).toEqual([{ refresh_token: TOKEN }]);
    // The sealed one is opened before Supabase sees it.
    await post({ refreshToken: sealed.refreshToken });
    expect(h.calls.at(-1)).toEqual({ refresh_token: "rt" });
  });

  it.each([
    ["not found", new AuthApiError("Invalid Refresh Token: Refresh Token Not Found", 400, "refresh_token_not_found")],
    ["already used", new AuthApiError("Invalid Refresh Token: Already Used", 400, "refresh_token_already_used")],
    ["revoked session", new AuthApiError("Session not found", 401, "session_not_found")],
    ["forbidden", new AuthApiError("nope", 403, "forbidden")],
  ])("401 for a token Supabase says is dead (%s)", async (_n, error) => {
    h.answer = () => ({ data: { session: null }, error });
    const res = await post({ refreshToken: TOKEN });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Sign in again.", code: "reauthorize" });
  });

  it.each([
    ["network", new AuthRetryableFetchError("fetch failed secret-host.internal", 0)],
    ["bad gateway", new AuthRetryableFetchError("502 upstream", 502)],
    ["unavailable", new AuthRetryableFetchError("503", 503)],
    ["server error", new AuthApiError("db exploded: password=hunter2", 500, "unexpected_failure")],
    ["rate limited", new AuthApiError("slow down", 429, "over_request_rate_limit")],
    ["unknown", new AuthUnknownError("???", new Error("x"))],
  ])("503 for a temporary problem (%s), without leaking Supabase's text", async (_n, error) => {
    h.answer = () => ({ data: { session: null }, error });
    const res = await post({ refreshToken: TOKEN });
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("30");
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "Could not refresh right now. Try again shortly.", code: "temporary" });
    for (const leak of ["secret-host", "hunter2", "db exploded", "502"]) expect(text).not.toContain(leak);
  });

  it("503 when the call throws", async () => {
    h.answer = () => new Error("socket hang up secret-host");
    const res = await post({ refreshToken: TOKEN });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret-host");
  });

  it("503 when Supabase answers with neither an error nor a session", async () => {
    h.answer = () => ({ data: { session: null }, error: null });
    expect((await post({ refreshToken: TOKEN })).status).toBe(503);
  });

  it("503 when the server is not configured", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    expect((await post({ refreshToken: TOKEN })).status).toBe(503);
  });

  it.each([{}, { refreshToken: 5 }, { refreshToken: "short" }])("401 for a missing or malformed token %j, without calling Supabase", async (body) => {
    expect((await post(body)).status).toBe(401);
    expect(h.calls).toEqual([]);
  });

  it("classifies by status, treating anything unknown as temporary", () => {
    expect(classifyRefreshError(null)).toBe("transient");
    expect(classifyRefreshError({})).toBe("transient");
    expect(classifyRefreshError({ status: 400 })).toBe("invalid");
    expect(classifyRefreshError({ status: 429 })).toBe("transient");
    expect(classifyRefreshError({ status: 500 })).toBe("transient");
    expect(classifyRefreshError({ name: "AuthRetryableFetchError", status: 400 })).toBe("transient");
  });
});
