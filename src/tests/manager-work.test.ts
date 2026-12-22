import { describe, expect, it, vi } from "vitest";
import { countPendingWorkApprovals, listPendingWorkApprovals } from "@/lib/manager-work";

function client(result: { data: unknown; error: unknown }, selects: string[] = []) {
  const q: Record<string, unknown> = {};
  q.select = (s: string) => { selects.push(s); return q; };
  for (const m of ["in", "eq", "order"]) q[m] = () => q;
  q.then = (res: (v: unknown) => void) => res(result);
  return { from: () => q } as never;
}

describe("manager work approval queries", () => {
  it("names the user foreign key (time_entries also links to profiles via reviewed_by)", async () => {
    const selects: string[] = [];
    await listPendingWorkApprovals(client({ data: [], error: null }, selects), ["o1"]);
    expect(selects[0]).toContain("profiles!time_entries_user_id_fkey");
  });

  it("maps rows and reports a failed load instead of an empty queue", async () => {
    const row = { id: "e1", organization_id: "o1", user_id: "u1", description: null, duration_seconds: 90, started_at: "2026-01-01", project: null, member: { full_name: "Ann", email: "a@x" } };
    const ok = await listPendingWorkApprovals(client({ data: [row], error: null }), ["o1"]);
    expect(ok).toMatchObject({ failed: false, entries: [{ memberName: "Ann", projectName: "General", durationSeconds: 90 }] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = await listPendingWorkApprovals(client({ data: null, error: { code: "PGRST201", message: "x" } }), ["o1"]);
    expect(bad).toEqual({ entries: [], failed: true });
    expect(await countPendingWorkApprovals(client({ data: null, error: { code: "x", message: "y" } }), ["o1"])).toBeNull();
  });
});
