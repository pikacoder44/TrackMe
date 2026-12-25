import type { SupabaseClient } from '@supabase/supabase-js'

export interface AdminOrganization {
  id: string
  name: string
  slug: string | null
  team_code: string | null
  color: string | null
  created_at: string
}

export interface AdminManagerMembership {
  id: string
  organization_id: string
  user_id: string
  role: string
  approval_status: string | null
}

export interface AdminManagerProfile {
  id: string
  full_name: string | null
  username: string | null
  email: string
  role: string
  approval_status: string | null
}

export interface AdminDailyReport {
  id: string
  organization_id: string
  manager_id: string
  file_name: string
  report_date: string
  created_at: string
}

export interface AdminManagerNotification {
  id: string
  manager_id: string
  organization_id: string | null
  notified_at: string
}

export interface AdminTeamManager {
  userId: string
  fullName: string
  username: string
  email: string
  hasUploadedToday: boolean
  isNotifiedToday: boolean
  lastNotifiedAt: string | null
}

export interface AdminTeamReport {
  id: string
  fileUrl: string
  fileName: string
  createdAt: string
  managerId: string
  managerName: string
}

export interface AdminTeamOverview {
  id: string
  name: string
  slug: string | null
  teamCode: string | null
  color: string
  createdAt: string
  managers: AdminTeamManager[]
  todayReports: AdminTeamReport[]
}

export function getManagerUnassignmentScope(organizationId: string, userId: string) {
  return {
    organization_id: organizationId,
    user_id: userId,
    role: 'manager',
  } as const
}

export function buildAdminTeamOverview(
  organization: AdminOrganization,
  memberships: AdminManagerMembership[],
  profiles: AdminManagerProfile[],
  reports: AdminDailyReport[],
  notifications: AdminManagerNotification[]
): AdminTeamOverview {
  const profilesById = new Map(profiles.map((profile) => [profile.id, profile]))
  const assignedManagers = memberships
    .filter((membership) =>
      membership.organization_id === organization.id &&
      membership.role === 'manager' &&
      membership.approval_status === 'approved'
    )
    .flatMap((membership) => {
      const profile = profilesById.get(membership.user_id)
      if (!profile || profile.role !== 'manager' || profile.approval_status !== 'approved') {
        return []
      }

      return [{ membership, profile }]
    })

  const managerIds = new Set(assignedManagers.map(({ profile }) => profile.id))
  const teamReports = reports
    .filter((report) => report.organization_id === organization.id && managerIds.has(report.manager_id))
    .sort((left, right) => right.created_at.localeCompare(left.created_at))
  const reportsByManager = new Set(teamReports.map((report) => report.manager_id))

  const managers = assignedManagers.map(({ profile }) => {
    const managerNotifications = notifications
      .filter((notification) =>
        notification.manager_id === profile.id &&
        (!notification.organization_id || notification.organization_id === organization.id)
      )
      .sort((left, right) => right.notified_at.localeCompare(left.notified_at))
    const latestNotification = managerNotifications[0]

    return {
      userId: profile.id,
      fullName: profile.full_name || profile.username || profile.email.split('@')[0] || 'Manager',
      username: profile.username || profile.email.split('@')[0] || 'manager',
      email: profile.email,
      hasUploadedToday: reportsByManager.has(profile.id),
      isNotifiedToday: Boolean(latestNotification),
      lastNotifiedAt: latestNotification?.notified_at ?? null,
    }
  })

  const managersById = new Map(managers.map((manager) => [manager.userId, manager]))

  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    teamCode: organization.team_code,
    color: organization.color || '#3B82F6',
    createdAt: organization.created_at,
    managers,
    todayReports: teamReports.map((report) => ({
      id: report.id,
      // Never the stored address: managers write that column.
      fileUrl: `/api/v1/manager/reports/${report.id}`,
      fileName: report.file_name,
      createdAt: report.created_at,
      managerId: report.manager_id,
      managerName: managersById.get(report.manager_id)?.fullName ?? 'Manager',
    })),
  }
}

/** Registered, approved managers. The caller has already confirmed a super admin. */
export async function listApprovedManagers(db: SupabaseClient) {
  const { data, error } = await db
    .from("profiles")
    .select("id, full_name, username, email, role, approval_status")
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .order("username");

  if (error || !data) {
    return [];
  }

  return data.map((p) => ({
    id: p.id,
    username: p.username || (p.email ? p.email.split("@")[0] : "manager"),
    fullName:
      p.full_name ||
      p.username ||
      (p.email ? p.email.split("@")[0] : "Manager"),
    email: p.email || "",
  }));
}
