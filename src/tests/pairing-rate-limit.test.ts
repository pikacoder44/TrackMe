import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ consume: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "192.0.2.1" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: { allowed: false, retry_after_seconds: 42 }, error: null }),
    from: () => ({ update: mocks.consume }),
  }),
}));

import { POST } from "@/app/api/v1/extension/pair/exchange/route";

describe("pairing exchange", () => {
  it("is rate limited before any code is checked", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://x";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "k";
    const res = await POST(
      new Request("http://t/api", { method: "POST", body: JSON.stringify({ code: "ABCD-EFGH" }) }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(mocks.consume).not.toHaveBeenCalled();
  });
});
