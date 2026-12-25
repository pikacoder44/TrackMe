// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; user_id: string; [key: string]: unknown };
const h = vi.hoisted(() => ({
  user: { id: "me" } as { id: string } | null,
  entries: [] as Row[],
  fail: false,
  ranges: [] as [number, number][],
}));

vi.mock("@/components/dashboard/export-csv-button", () => ({
  ExportCsvButton: ({ load }: { load?: unknown }) => <button disabled={!load}>Export CSV</button>,
}));
vi.mock("@/components/dashboard/manual-time-dialog", () => ({ ManualTimeDialog: () => null }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user } }) },
    from: (table: string) => {
      let rows: Row[] = table === "time_entries" ? [...h.entries] : [];
      let head = false;
      const q = {
        select: (_: string, o?: { head?: boolean }) => { head = Boolean(o?.head); return q; },
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; },
        gte: (k: string, v: string) => { rows = rows.filter((r) => String(r[k]) >= v); return q; },
        order: () => q,
        range: (a: number, b: number) => { h.ranges.push([a, b]); rows = rows.slice(a, b + 1); return q; },
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve(h.fail ? { data: null, error: { message: "x" } } : { data: head ? null : rows, count: rows.length, error: null }).then(ok),
      };
      return q;
    },
  }),
}));

import { exportMyHistoryAction } from "@/app/member/history/actions";
import HistoryPage from "@/app/member/history/page";
import { HISTORY_PAGE_ROWS, historyPage } from "@/lib/history";

const entry = (i: number, user = "me", extra = {}): Row => ({
  id: `e${i}`, user_id: user, started_at: new Date(Date.now() - i * 3_600_000).toISOString(),
  ended_at: null, duration_seconds: 60, entry_type: "automatic", approval_status: "approved",
  flag_reason: null, description: `Work ${i}`, project: null, ...extra,
});
const open = async (page?: string) =>
  render(await HistoryPage({ searchParams: Promise.resolve({ page }) }));
const rows = () => screen.getAllByRole("row").length - 1;

beforeEach(() => {
  h.user = { id: "me" };
  h.fail = false;
  h.ranges = [];
  h.entries = Array.from({ length: HISTORY_PAGE_ROWS + 5 }, (_, i) => entry(i));
});
afterEach(cleanup);

describe("work history pages", () => {
  it("shows one page at a time and links to the next one", async () => {
    await open();
    expect(rows()).toBe(HISTORY_PAGE_ROWS);
    expect(screen.getByRole("link", { name: "Older" })).toHaveAttribute("href", "/member/history?page=2");
    expect(screen.queryByRole("link", { name: "Newer" })).toBeNull();
    cleanup();
    await open("2");
    expect(rows()).toBe(5);
    expect(screen.getByRole("link", { name: "Newer" })).toHaveAttribute("href", "/member/history");
    expect(screen.queryByRole("link", { name: "Older" })).toBeNull();
  });

  it("the last 7 days and the waiting count are the same on every page", async () => {
    h.entries.push(entry(400, "me", { entry_type: "manual", approval_status: "pending" }));
    const week = async (page: string) => {
      await open(page);
      const text = screen.getByRole("region", { name: "Last 7 days" }).textContent;
      cleanup();
      return text;
    };
    const first = await week("1");
    expect(first).toContain("Last 7 days55m");
    expect(first).toMatch(/waiting for review1$/);
    expect(await week("2")).toBe(first);
  });

  it("a full last page has no Older link, and a page past the end goes back to the first", async () => {
    h.entries = h.entries.slice(0, HISTORY_PAGE_ROWS);
    await open();
    expect(screen.queryByRole("navigation")).toBeNull();
    await expect(open("2")).rejects.toThrow("redirect /member/history");
  });

  it("reads odd page numbers as the first page", () => {
    for (const bad of [undefined, "", "0", "-1", "1.5", "abc", "99999999", ["2", "3"]]) expect(historyPage(bad)).toBe(1);
    expect(historyPage("7")).toBe(7);
  });
});

describe("work history export", () => {
  it("holds every entry of the signed-in person and nobody else's", async () => {
    h.entries = [...Array.from({ length: 1200 }, (_, i) => entry(i)), entry(1, "someone")];
    const all = await exportMyHistoryAction();
    expect(all).toHaveLength(1200);
    expect(all[0]).toMatchObject({ id: "e0", project_name: "General", duration_seconds: 60 });
  });

  it("fails instead of giving half a file, and needs a signed-in person", async () => {
    h.fail = true;
    await expect(exportMyHistoryAction()).rejects.toThrow();
    h.fail = false;
    h.user = null;
    await expect(exportMyHistoryAction()).rejects.toThrow();
  });
});
