import { cookies } from "next/headers";
import { WORKSPACE_COOKIE } from "@/lib/manager-work-constants";
import type { SupabaseClient } from "@supabase/supabase-js";

type Embedded<T> = T | T[] | null;
const one = <T>(value: Embedded<T>): T | null =>
  Array.isArray(value) ? (value[0] ?? null) : value;

/**
 * Manager-side queries shared by the Overview, Team and Reports pages, so all
 * three count the same records in the same workspaces. Row access is still enforced by RLS; this only scopes what we ask for.
 */

export interface Workspace {
  id: string;
  name: string;
}


/** Someone waiting to join: their place in the team, or their account, is still undecided. */
export function isJoinRequest(
  membershipStatus: string | null,
  profileStatus: string | null | undefined,
): boolean {
  return membershipStatus !== "rejected" &&
    (membershipStatus === "pending" || profileStatus === "pending");
}

/** Teams the user manages as an approved manager, oldest first. */
export async function getManagerWorkspaces(
  supabase: SupabaseClient,
  userId: string,
): Promise<Workspace[]> {
  const { data, error } = await supabase
    .from("organization_members")
    .select("organization_id, organization:organizations(id, name)")
    .eq("user_id", userId)
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .order("created_at");
  if (error) throw error;
  const byId = new Map<string, Workspace>();
  for (const row of data ?? []) {
    const org = one(row.organization as Embedded<{ name: string | null }>);
    const id = row.organization_id as string;
    if (!byId.has(id)) byId.set(id, { id, name: org?.name || "Team" });
  }
  return [...byId.values()];
}

/**
 * Whether this person is an approved manager of the team. The extension follows
 * a manager's shift into any such team, and into no other.
 */
export async function managesWorkspace(
  supabase: SupabaseClient,
  userId: string,
  organizationId: string,
): Promise<boolean> {
  return (await getManagerWorkspaces(supabase, userId)).some((w) => w.id === organizationId);
}

async function readSelectedId(): Promise<string | undefined> {
  try {
    return (await cookies()).get(WORKSPACE_COOKIE)?.value;
  } catch {
    return undefined; // no request scope (for example in unit tests)
  }
}

/**
 * The one team every manager page shows. The saved choice is only a hint: it
 * is used when it is one of the teams this manager actually manages, otherwise
 * the first team is used.
 */
export async function getSelectedWorkspace(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ workspaces: Workspace[]; selected: Workspace | null }> {
  const workspaces = await getManagerWorkspaces(supabase, userId);
  const wanted = await readSelectedId();
  const selected = workspaces.find((w) => w.id === wanted) ?? workspaces[0] ?? null;
  return { workspaces, selected };
}

export interface PendingWorkEntry {
  id: string;
  organizationId: string;
  userId: string;
  memberName: string;
  projectName: string;
  description: string | null;
  durationSeconds: number;
  startedAt: string;
  endedAt: string | null;
}


/**
 * Time members added by hand that waits for a manager decision. Recorded shifts
 * never wait: they count on their own (see work-hours.ts). time_entries links to
 * profiles twice (user_id, reviewed_by), so the member embed must name its
 * foreign key or PostgREST rejects the query.
 */
export async function listPendingWorkApprovals(
  supabase: SupabaseClient,
  organizationIds: string[],
): Promise<{ entries: PendingWorkEntry[]; failed: boolean }> {
  if (organizationIds.length === 0) return { entries: [], failed: false };
  const { data, error } = await supabase
    .from("time_entries")
    .select(
      `id, organization_id, user_id, description, duration_seconds, started_at, ended_at,
       project:projects(name),
       member:profiles!time_entries_user_id_fkey(full_name, email)`,
    )
    .in("organization_id", organizationIds)
    .eq("entry_type", "manual")
    .eq("approval_status", "pending")
    .order("started_at", { ascending: false });
  if (error) {
    console.error("[manager] pending work approvals failed:", error.code, error.message);
    return { entries: [], failed: true };
  }
  const entries = (data ?? []).map((row) => {
    const member = one(row.member as Embedded<{ full_name: string | null; email: string }>);
    const project = one(row.project as Embedded<{ name: string }>);
    return {
      id: row.id as string,
      organizationId: row.organization_id as string,
      userId: row.user_id as string,
      memberName: member?.full_name || member?.email || "Team member",
      projectName: project?.name || "General",
      description: (row.description as string | null) ?? null,
      durationSeconds: (row.duration_seconds as number | null) ?? 0,
      startedAt: row.started_at as string,
      endedAt: (row.ended_at as string | null) ?? null,
    };
  });
  return { entries, failed: false };
}

/** Same filter as the list above, without the joins. `null` means the count could not be read. */
export async function countPendingWorkApprovals(
  supabase: SupabaseClient,
  organizationIds: string[],
): Promise<number | null> {
  if (organizationIds.length === 0) return 0;
  // A head count: a list of ids would stop at the server's 1000-row limit.
  const { count, error } = await supabase
    .from("time_entries")
    .select("id", { count: "exact", head: true })
    .in("organization_id", organizationIds)
    .eq("entry_type", "manual")
    .eq("approval_status", "pending");
  if (error) {
    console.error("[manager] pending work count failed:", error.code, error.message);
    return null;
  }
  return count ?? 0;
}

/**
 * The other managers who could approve something for `userId` in this team, by
 * the same rule as the database (attendance_is_manager_of). Null when that could
 * not be read: callers then say nothing rather than claim there is nobody.
 */
export async function listOtherManagers(
  supabase: SupabaseClient,
  organizationId: string,
  userId: string,
): Promise<{ userId: string; name: string }[] | null> {
  const memberships = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .neq("user_id", userId);
  if (memberships.error) return null;
  const ids = (memberships.data ?? []).map((m) => m.user_id as string);
  if (ids.length === 0) return [];
  const profiles = await supabase
    .from("profiles")
    .select("id, full_name, email")
    .in("id", ids)
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .not("is_pending_signup", "is", true);
  if (profiles.error) return null;
  return (profiles.data ?? []).map((p) => ({
    userId: p.id as string,
    name: (p.full_name || (p.email as string | null)?.split("@")[0] || "Manager") as string,
  }));
}

/** The person's own open shift, in whichever team it is. */
export async function findOpenShift(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase
    .from("work_sessions")
    .select("id, status, started_at, project_id, notes, organization_id")
    .eq("user_id", userId)
    .in("status", ["active", "paused"])
    .maybeSingle();
  return data as {
    id: string; status: "active" | "paused"; started_at: string;
    project_id: string | null; notes: string | null; organization_id: string;
  } | null;
}
