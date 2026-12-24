import { describe, expect, it, vi } from "vitest";
import { allRows, PAGE_ROWS } from "@/lib/supabase/all-rows";

const rows = Array.from({ length: PAGE_ROWS * 2 + 5 }, (_, i) => i);
const page = (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null });

describe("allRows", () => {
  it("reads past the server's row limit", async () => {
    expect((await allRows(page)).data).toEqual(rows);
  });
  it("stops at the first short page", async () => {
    const short = vi.fn(async () => ({ data: [1], error: null }));
    await allRows(short);
    expect(short).toHaveBeenCalledTimes(1);
  });
  it("reports an error instead of passing a partial list off as complete", async () => {
    const failing = async (from: number) => (from ? { data: null, error: "boom" } : { data: rows.slice(0, PAGE_ROWS), error: null });
    expect((await allRows(failing)).error).toBe("boom");
  });
});
