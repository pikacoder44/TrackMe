import { beforeEach, describe, expect, it, vi } from "vitest";

/** A table with a primary key, whose reads honour every filter, like the real one under row security. */
const h = vi.hoisted(() => ({
  user: { id: "me" },
  membership: { role: "manager", approval_status: "approved" } as Record<string, unknown> | null,
  rows: {} as Record<string, Record<string, unknown>[]>,
  revalidated: [] as string[],
}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => h.revalidated.push(path) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
    from: (table: string) => {
      const rows = (h.rows[table] ??= []);
      const filters: [string, unknown][] = [];
      const read = async () => ({
        data: table === "organization_members" ? h.membership : (rows.find((r) => filters.every(([k, v]) => r[k] === v)) ?? null),
        error: null,
      });
      const q = {
        select: () => q,
        eq: (key: string, value: unknown) => { filters.push([key, value]); return q; },
        single: read,
        maybeSingle: read,
        insert: async (row: Record<string, unknown>) => {
          if (rows.some((r) => r.id === row.id)) return { error: { code: "23505", message: "duplicate key" } };
          rows.push(row);
          return { error: null };
        },
      };
      return q;
    },
  }),
}));

import { logManualTimeEntry, uploadDailyReportAction } from "@/app/dashboard/actions";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const form = (values: Record<string, string | File>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ organizationId: "team", ...values })) f.set(k, v);
  return f;
};
const time = (submissionId: string, change: Record<string, string> = {}) =>
  logManualTimeEntry(form({ submissionId, durationHours: "2", description: "Docs", projectId: "p1", ...change }));
const report = (submissionId: string, name = "day.csv", content = "a,b") =>
  uploadDailyReportAction(form({ submissionId, reportFile: new File([content], name, { type: "text/csv" }) }));

beforeEach(() => {
  h.user = { id: "me" };
  h.membership = { role: "manager", approval_status: "approved" };
  h.rows = {};
  h.revalidated = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("manual time", () => {
  it("sent again later with the same id: success, one entry, unchanged", async () => {
    vi.useFakeTimers();
    try {
      expect(await time(A)).toEqual({ success: true });
      const saved = structuredClone(h.rows.time_entries);
      vi.advanceTimersByTime(60_000); // another started_at
      h.revalidated = [];
      expect(await time(A)).toEqual({ success: true });
      expect(h.rows.time_entries).toEqual(saved);
      expect(h.revalidated).toContain("/member/history");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<Record<string, string>>([{ durationHours: "3" }, { description: "Other" }, { projectId: "" }])("changed on retry (%o): says so and keeps the first", async (change) => {
    await time(A);
    const saved = structuredClone(h.rows.time_entries);
    expect(await time(A, change)).toMatchObject({ code: "already_saved" });
    expect(h.rows.time_entries).toEqual(saved);
  });

  it.each([{ user_id: "someone" }, { organization_id: "other team" }])("an id that belongs elsewhere (%o) is an error and reveals nothing", async (owner) => {
    await time(A);
    Object.assign(h.rows.time_entries[0], owner);
    const res = await time(A);
    expect(res).toEqual({ error: "Something went wrong. Please try again." });
    expect(h.rows.time_entries).toHaveLength(1);
  });

  it("two identical entries with their own ids are both kept", async () => {
    await time(A);
    expect(await time(B)).toEqual({ success: true });
    expect(h.rows.time_entries).toHaveLength(2);
  });

  it("a retry still needs approval, and an id must be a UUID", async () => {
    await time(A);
    h.membership = { approval_status: "pending" };
    expect(await time(A)).toHaveProperty("error");
    h.membership = { approval_status: "approved" };
    expect(await time("not-an-id")).toHaveProperty("error");
    expect(h.rows.time_entries).toHaveLength(1);
  });
});

describe("daily report", () => {
  it("sent again with the same id: success, one report", async () => {
    await report(A);
    expect(await report(A)).toEqual({ success: true, fileName: "day.csv" });
    expect(h.rows.daily_reports).toHaveLength(1);
  });

  it.each([["other name", "new.csv", "a,b"], ["other content", "day.csv", "a,c"]])("%s on retry: says so and keeps the first", async (_, name, content) => {
    await report(A);
    const saved = structuredClone(h.rows.daily_reports);
    expect(await report(A, name, content)).toMatchObject({ code: "already_saved", fileName: "day.csv" });
    expect(h.rows.daily_reports).toEqual(saved);
  });

  it.each([{ manager_id: "someone" }, { organization_id: "other team" }])("an id that belongs elsewhere (%o) is an error and reveals nothing", async (owner) => {
    await report(A);
    Object.assign(h.rows.daily_reports[0], owner);
    expect(await report(A)).toEqual({ error: "Something went wrong. Please try again." });
    expect(h.rows.daily_reports).toHaveLength(1);
  });

  it("a replacement with its own id is added, also with the same file", async () => {
    await report(A);
    expect(await report(B)).toMatchObject({ success: true });
    expect(h.rows.daily_reports).toHaveLength(2);
  });

  it("a retry by someone who no longer manages the team is refused", async () => {
    await report(A);
    h.membership = null;
    expect(await report(A)).toMatchObject({ error: expect.stringContaining("Unauthorized") });
  });
});
