import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ upserted: [] as Record<string, unknown>[] }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }),
      upsert: (rows: Record<string, unknown>[]) => {
        h.upserted.push(...rows);
        return { select: async () => ({ data: rows.map((_, i) => ({ id: i })), error: null }) };
      },
    }),
  }),
}));
// The sync route counts every request; the counter is a service-role call.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: { allowed: true, retry_after_seconds: 0 }, error: null }),
  }),
}));
vi.mock("@/lib/tracking-access", () => ({
  getTrackingAccess: async () => ({ ok: true, user: { id: "u1" }, organizationId: "o1" }),
}));

import { POST } from "@/app/api/v1/events/sync/route";
import { GET as health } from "@/app/api/health/route";

let n = 0;
const key = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const withKey = (e: unknown) => (e && typeof e === "object" ? { idempotency_key: key(), ...e } : e);
const post = (events: unknown[]) =>
  POST(new Request("http://x/api/v1/events/sync", { method: "POST", body: JSON.stringify({ events: events.map(withKey) }) }) as never);

describe("event ingestion", () => {
  beforeEach(() => { h.upserted = []; });

  it("keeps ticks, drops attendance and unknown types, and still answers 200 with a count", async () => {
    const res = await post([
      { event_type: "active_tick" },
      { is_active: false },
      { event_type: "break_start" },
      { event_type: "break_end" },
      { event_type: "clock_out" },
      { event_type: 5 },
      null,
    ]);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: 7, synced: 2, rejected: 5 });
    expect(h.upserted.map((r) => r.event_type)).toEqual(["active_tick", "idle_tick"]);
  });

  it("an all-rejected batch is a 200 (the extension must not retry it forever)", async () => {
    const res = await post([{ event_type: "break_start" }]);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ synced: 0, rejected: 1 });
    expect(h.upserted).toEqual([]);
  });
});

describe("/api/health attendance readiness", () => {
  const call = async (rpc: () => Response | Promise<Response>) => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supa.test";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.includes("/rpc/attendance_ready") ? rpc() : new Response("{}", { status: 200 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await health();
    return { status: res.status, body: await res.json() };
  };

  it("is ok only when the readiness function answers true", async () => {
    expect(await call(() => Response.json(true))).toEqual({ status: 200, body: { status: "ok" } });
  });

  it.each([
    ["false", () => Response.json(false)],
    ["missing function", () => Response.json({ code: "PGRST202", message: "relation public.secret_table does not exist", hint: "db password=hunter2" }, { status: 404 })],
    ["unreachable", () => { throw new Error("connect ECONNREFUSED 10.0.0.5:5432"); }],
  ])("is down, with no database detail, when %s", async (_n, rpc) => {
    const out = await call(rpc);
    expect(out.status).toBe(503);
    expect(out.body).toEqual({ status: "down", reason: "Attendance service is not ready." });
  });
});

// Every direct writer of the attendance tables, so a new one cannot slip in.
describe("direct writers of attendance tables", () => {
  const root = path.join(__dirname, "../..");
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { if (!["node_modules", "tests", ".next"].includes(f.name)) walk(p); }
      else if (/\.(ts|tsx|js|mjs)$/.test(f.name)) files.push(p);
    }
  };
  walk(path.join(root, "src")); walk(path.join(root, "extension"));

  const writers = (table: string) =>
    files.filter((f) => new RegExp(`from\\(["']${table}["']\\)\\s*\\.(insert|update|upsert|delete)\\(`).test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(root, f));

  it("nothing writes work_sessions outside the database functions", () => {
    expect(writers("work_sessions")).toEqual([]);
  });
  it("activity_events is written only by event ingestion", () => {
    expect(writers("activity_events")).toEqual(["src/app/api/v1/events/sync/route.ts"]);
  });
  it("time_entries is written only by the manual-time Server Action", () => {
    expect(writers("time_entries")).toEqual(["src/app/dashboard/actions.ts"]);
  });
});
