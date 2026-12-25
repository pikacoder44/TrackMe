import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  user: { id: "u1", email: "admin@x.io" } as { id: string; email: string } | null,
  role: "super_admin" as string,
  membership: { approval_status: "approved" } as { approval_status: string } | null,
  manager: { role: "manager", approval_status: "approved" } as Record<string, unknown> | null,
  inserts: [] as { table: string; row: Record<string, unknown> }[],
  uploads: 0,
  tables: {} as Record<string, unknown[]>,
  updates: [] as { table: string; row: Record<string, unknown> }[],
  updateError: null as { code?: string; message: string } | null,
  readError: null as { message: string } | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
    storage: {
      from: () => ({
        upload: async () => { h.uploads++; return { data: null, error: { message: "bucket missing" } }; },
        getPublicUrl: () => ({ data: { publicUrl: "https://x/y" } }),
      }),
    },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const self = () => q;
      Object.assign(q, {
        select: self, eq: self, in: self, order: self, limit: self, ilike: self,
        range: async (from: number) => h.readError ? { data: null, error: h.readError } : ({ data: (h.tables[table] ?? []).slice(from, from + 1000) }),
        maybeSingle: async () => ({ data: table === "organization_members" ? h.membership : null }),
        single: async () => ({ data: table === "organization_members" ? h.manager : null }),
        insert: async (row: Record<string, unknown>) => { h.inserts.push({ table, row }); return { error: null }; },
        update: (row: Record<string, unknown>) => { h.updates.push({ table, row }); return { eq: async () => ({ error: h.updateError }) }; },
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: h.tables[table] ?? [], count: (h.tables[table] ?? []).length, error: null }),
      });
      return q;
    },
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({ resolveUserSystemRole: async () => ({ role: h.role }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/admin", async () => {
  const { createClient } = await import("@/lib/supabase/server");
  const { from } = await createClient();
  return { createAdminClient: () => ({ from, rpc: async () => ({ data: { allowed: true, retry_after_seconds: 0 }, error: null }) }) };
});
vi.mock("@/lib/supabase/middleware", () => ({ createMiddlewareClient: async () => ({}) }));

import { logManualTimeEntry, uploadDailyReportAction } from "@/app/dashboard/actions";
import { regenerateTeamCode, updateTeamCode } from "@/app/manager/settings/actions";
import { GET as exportAudit } from "@/app/api/v1/admin/export-audit/route";
import { generateTeamCode, MIN_TEAM_CODE_LENGTH } from "@/lib/team-code";
import { proxy } from "@/proxy";

const form = (v: Record<string, string | File>) => { const f = new FormData(); Object.entries(v).forEach(([k, x]) => f.set(k, x)); return f; };
const ORG = "22222222-2222-4222-8222-222222222222";
const submissionId = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  h.user = { id: "u1", email: "admin@x.io" };
  h.role = "super_admin";
  h.membership = { approval_status: "approved" };
  h.manager = { role: "manager", approval_status: "approved" };
  h.inserts = []; h.updates = []; h.uploads = 0; h.tables = {}; h.updateError = null; h.readError = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Team Codes are not guessable", () => {
  it("generated codes are long, random and unambiguous", () => {
    const codes = new Set(Array.from({ length: 500 }, generateTeamCode));
    expect(codes.size).toBe(500);
    for (const c of codes) expect(c).toMatch(/^TRACK-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
  });
  it("a manager cannot choose a short code", async () => {
    const res = await updateTeamCode(form({ organizationId: ORG, teamCode: "abcd" }));
    expect(res).toMatchObject({ error: expect.stringContaining(String(MIN_TEAM_CODE_LENGTH)) });
    expect(h.updates).toEqual([]);
  });
  it("regenerating saves a strong code, and retries when the code is taken", async () => {
    const res = await regenerateTeamCode(ORG);
    expect(res).toMatchObject({ success: true, teamCode: expect.stringMatching(/^TRACK-[A-Z2-9]{8}$/) });
    h.updates = [];
    h.updateError = { code: "23505", message: "duplicate" };
    const failed = await regenerateTeamCode(ORG);
    expect(failed).toHaveProperty("error");
    expect(h.updates.length).toBe(5);
  });
});

describe("manual time entries", () => {
  const entry = (hours: string) => form({ organizationId: ORG, submissionId, durationHours: hours });
  it.each(["Infinity", "1e9", "25", "0", "-2", "abc"])("rejects %s hours without writing", async (hours) => {
    const res = await logManualTimeEntry(entry(hours));
    expect(res).toHaveProperty("error");
    expect(h.inserts).toEqual([]);
  });
  it("only approved members can log time", async () => {
    h.membership = { approval_status: "pending" };
    expect(await logManualTimeEntry(entry("2"))).toHaveProperty("error");
    h.membership = null;
    expect(await logManualTimeEntry(entry("2"))).toHaveProperty("error");
    expect(h.inserts).toEqual([]);
  });
  it("an approved member's entry is saved as pending for review", async () => {
    expect(await logManualTimeEntry(entry("2.5"))).toEqual({ success: true });
    expect(h.inserts[0].row).toMatchObject({ entry_type: "manual", approval_status: "pending", user_id: "u1", duration_seconds: 9000 });
  });
});

describe("daily report upload limits", () => {
  const file = (name: string, size: number) => new File([new Uint8Array(size)], name);
  it("rejects oversized and unexpected files before uploading", async () => {
    expect(await uploadDailyReportAction(form({ organizationId: ORG, submissionId, reportFile: file("r.docx", 6 * 1024 * 1024) }))).toMatchObject({ error: expect.stringContaining("too large") });
    expect(await uploadDailyReportAction(form({ organizationId: ORG, submissionId, reportFile: file("run.exe", 10) }))).toMatchObject({ error: expect.stringContaining("Word, PDF") });
    expect(await uploadDailyReportAction(form({ organizationId: ORG, submissionId, reportFile: file("page.html", 10) }))).toHaveProperty("error");
    expect(h.uploads).toBe(0);
    expect(h.inserts).toEqual([]);
  });
  it("accepts a normal report", async () => {
    expect(await uploadDailyReportAction(form({ organizationId: ORG, submissionId, reportFile: file("r.docx", 10) }))).toMatchObject({ success: true });
  });
});

describe("Super Admin audit export", () => {
  it("lists teams and managers but no Team Codes or employee details", async () => {
    h.tables = {
      organizations: [{ id: "o1", name: "Alpha Team", slug: "alpha", team_code: "TRACK-SECRET99", require_approval: true }],
      organization_members: [
        { id: "m1", organization_id: "o1", user_id: "a", role: "manager", approval_status: "approved", profile: { email: "boss@x.io", full_name: "Bea Boss" }, organization: { name: "Alpha Team" } },
        { id: "m2", organization_id: "o1", user_id: "b", role: "member", approval_status: "approved", profile: { email: "worker@x.io", full_name: "Wally Worker" }, organization: { name: "Alpha Team" } },
      ],
      work_sessions: [{ id: "s1", status: "active" }],
      time_entries: [{ duration_seconds: 3600 }, { duration_seconds: 7200 }],
    };
    const res = await exportAudit();
    expect(res.status).toBe(200);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("Alpha Team");
    expect(xml).toContain("Bea Boss");
    expect(xml).toContain("3.0 hours");
    expect(xml).not.toContain("TRACK-SECRET99");
    expect(xml).not.toContain("worker@x.io");
    expect(xml).not.toContain("Wally Worker");
  });
  it("counts recorded shifts and approved manual time only", async () => {
    h.tables = { time_entries: [
      { duration_seconds: 3600, entry_type: "automatic", approval_status: "pending" },
      { duration_seconds: 3600, entry_type: "automatic", approval_status: "approved" },
      { duration_seconds: 36000, entry_type: "automatic", approval_status: "rejected" },
      { duration_seconds: 3600, entry_type: "manual", approval_status: "approved" },
      { duration_seconds: 36000, entry_type: "manual", approval_status: "pending" },
    ] };
    const zip = await JSZip.loadAsync(await (await exportAudit()).arrayBuffer());
    expect(await zip.file("word/document.xml")!.async("string")).toContain("3.0 hours");
  });
  it("fails instead of reporting too few hours when entries cannot be read", async () => {
    h.readError = { message: "relation secret_detail" };
    const res = await exportAudit();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret_detail");
  });
  it("is closed to everyone but a Super Admin", async () => {
    h.role = "manager";
    expect((await exportAudit()).status).toBe(403);
    h.user = null;
    expect((await exportAudit()).status).toBe(401);
  });
});

describe("API cross-origin rules", () => {
  const call = (origin?: string, method = "OPTIONS") =>
    proxy(new NextRequest("http://app.test/api/v1/events/sync", { method, headers: origin ? { origin } : {} }));
  const allowed = async (origin?: string, method?: string) =>
    (await call(origin, method)).headers.get("access-control-allow-origin");
  afterEach(() => { vi.unstubAllEnvs(); });

  describe.each(["OPTIONS", "GET"])("%s in production", (method) => {
    beforeEach(() => { vi.stubEnv("NODE_ENV", "production"); });
    it.each(["http://app.test", "chrome-extension://abc", "moz-extension://abc"])("allows %s", async (origin) => {
      expect(await allowed(origin, method)).toBe(origin);
    });
    it.each(["http://localhost:3000", "http://localhost:5173", "https://evil.test", "http://app.test.evil.test", "null", undefined])(
      "names no allowed origin for %s",
      async (origin) => { expect(await allowed(origin, method)).toBeNull(); },
    );
  });
  it("allows localhost in development, but no other unknown origin", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(await allowed("http://localhost:3000")).toBe("http://localhost:3000");
    expect(await allowed("https://evil.test")).toBeNull();
  });
  it("answers every preflight with the same methods and headers, varies by origin, never sends credentials", async () => {
    for (const origin of ["chrome-extension://abc", "https://evil.test", undefined]) {
      const res = await call(origin);
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT, DELETE, OPTIONS");
      expect(res.headers.get("access-control-allow-headers")).toBe("Content-Type, Authorization, x-session-id, x-organization-id");
      expect(res.headers.get("vary")).toBe("Origin");
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    }
  });
});
