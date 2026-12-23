import type { AttentionItem } from "@/app/manager/dashboard-client";

/** One row of the database function attendance_exceptions (migration 00028). */
export interface AttendanceException {
  kind: string;
  user_id: string;
  session_id: string | null;
  time_entry_id: string | null;
  started_at: string;
  scheduled_end: string | null;
}

/** Most urgent first. */
const KINDS: Record<string, { label: string; description: string }> = {
  close_failed: { label: "shift could not be ended", description: "The automatic clock-out failed. End the shift by hand." },
  overdue: { label: "shift is past its end time", description: "It is still open. Check it or end it by hand." },
  long_shift: { label: "unusually long shift", description: "Someone may have forgotten to clock out." },
  invalid_time: { label: "time entry needs checking", description: "Its hours don't match its start and end times." },
  no_shift_today: { label: "working outside the schedule", description: "No shift is planned or approved now. It ends with the next planned shift." },
  ending_soon: { label: "shift ends soon", description: "It ends by itself unless you add extra time." },
};
const SHOWN = 6;

/** The manager's own shift: they can clock out, but every change needs someone else. */
const OWN: Record<string, string> = {
  close_failed: "The automatic clock-out failed. Another manager has to end it.",
  overdue: "It is still open. Clock out in Your shift.",
  long_shift: "If you forgot to clock out, another manager can correct the hours.",
  invalid_time: "Another manager has to check it.",
  no_shift_today: "No shift is planned or approved now. It ends with the next planned shift.",
  ending_soon: "It ends by itself. Another manager can add extra time.",
};

/** Attention rows, one per member and problem, each linking to that member's records. */
export function describeExceptions(
  rows: AttendanceException[],
  names: Map<string, string>,
  selfId?: string,
): AttentionItem[] {
  const order = Object.keys(KINDS);
  const unique = new Map<string, AttendanceException>();
  for (const row of rows) {
    if (KINDS[row.kind]) unique.set(`${row.kind}:${row.user_id}`, unique.get(`${row.kind}:${row.user_id}`) ?? row);
  }
  const sorted = [...unique.entries()].sort(([, a], [, b]) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const items: AttentionItem[] = sorted.slice(0, SHOWN).map(([key, row]) => ({
    key,
    kind: "shift",
    label: `${row.user_id === selfId ? "You" : names.get(row.user_id) ?? "Former member"}: ${KINDS[row.kind].label}`,
    description: row.user_id === selfId ? OWN[row.kind] : KINDS[row.kind].description,
    href: row.user_id === selfId && !row.time_entry_id ? "#my-shift" : `/manager/members/${row.user_id}#records`,
  }));
  if (sorted.length > SHOWN) {
    items.push({
      key: "more-exceptions",
      kind: "shift",
      count: sorted.length - SHOWN,
      label: "more shifts to check",
      description: "Open a member to see their records",
      href: "/manager/members",
    });
  }
  return items;
}
