import { describe, expect, it, vi } from "vitest";
import { formatSupabaseError } from "@/lib/supabase/error-utils";

const unreachableMessage =
  "Database unreachable: Supabase project may be paused or offline. Check Supabase dashboard or network connection.";
const connectionRefusedMessage =
  "Local database connection refused. Ensure local Supabase/Docker is running.";

describe("Supabase error formatting", () => {
  it("formats fetch failures caused by DNS resolution errors", () => {
    const cause = Object.assign(
      new Error("getaddrinfo ENOTFOUND example.supabase.co"),
      {
        code: "ENOTFOUND",
      },
    );

    expect(formatSupabaseError(new Error("fetch failed", { cause }))).toBe(
      unreachableMessage,
    );
  });

  it("formats local connection refusals", () => {
    const cause = Object.assign(
      new Error("connect ECONNREFUSED 127.0.0.1:54321"),
      {
        code: "ECONNREFUSED",
      },
    );

    expect(formatSupabaseError(new Error("fetch failed", { cause }))).toBe(
      connectionRefusedMessage,
    );
  });

  it("formats HTTP 540 responses as unreachable", () => {
    expect(
      formatSupabaseError({ status: 540, message: "Project is paused" }),
    ).toBe(unreachableMessage);
  });

  it("formats connect timeouts as unreachable", () => {
    expect(
      formatSupabaseError({
        code: "UND_ERR_CONNECT_TIMEOUT",
        message: "Connect Timeout Error",
      }),
    ).toBe(unreachableMessage);
  });

  it.each(["23505", "42501", "P0001", "PGRST204"])("never shows database text (%s)", (code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(formatSupabaseError({ code, message: 'violates constraint "x"' })).toBe(
      "Something went wrong. Please try again.",
    );
  });

  it("preserves the underlying message for other Supabase errors", () => {
    expect(formatSupabaseError({ message: "Invalid login credentials" })).toBe(
      "Invalid login credentials",
    );
  });
});
