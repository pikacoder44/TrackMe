"use server";

import type { CSVEntry } from "@/components/dashboard/export-csv-button";
import { ownEntries } from "@/lib/history";
import { allRows } from "@/lib/supabase/all-rows";
import { createClient } from "@/lib/supabase/server";
import { describeEntry } from "@/lib/work-hours";

/** Every time entry of the signed-in person, for the CSV file. The page itself shows one page. */
export async function exportMyHistoryAction(): Promise<CSVEntry[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in");

  const { data, error } = await allRows((from, to) => ownEntries(supabase, user.id, from, to));
  // Half a file would look like a complete one.
  if (error) throw new Error("Export failed");
  return data.map((e) => {
    const project = Array.isArray(e.project) ? e.project[0] : e.project;
    return {
      id: e.id,
      description: e.description,
      project_name: project?.name || "General",
      duration_seconds: e.duration_seconds,
      started_at: e.started_at,
      ended_at: e.ended_at,
      approval_status: describeEntry(e).label,
    };
  });
}
