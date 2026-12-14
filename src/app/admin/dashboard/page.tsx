import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveUserSystemRole } from '@/lib/auth-rbac'
import { AdminDashboardClient } from './admin-dashboard-client'
import { getCandidateManagers } from './actions'

interface ProfileData {
  id: string
  full_name: string | null
  username: string | null
  email: string
  role?: string
  approval_status?: string | null
  created_at?: string
  updated_at?: string
}

interface MemberRecord {
  id: string
  organization_id: string
  user_id: string
  role: string
  approval_status: string | null
  created_at: string
  profile?: ProfileData | null
}

interface DailyReportRecord {
  id: string
  organization_id: string
  manager_id: string
  file_url: string
  file_name: string
  report_date: string
  created_at: string
}

interface NotificationRecord {
  id: string
  manager_id: string
  organization_id: string | null
  notified_at: string
}

export default async function AdminDashboardPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { role } = await resolveUserSystemRole(supabase, user)
  if (role !== 'super_admin') {
    redirect(role === 'manager' ? '/dashboard' : '/install')
  }

  const adminClient = createAdminClient()
  const db = adminClient || supabase

  const todayStr = new Date().toISOString().slice(0, 10)
  // eslint-disable-next-line react-hooks/purity
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const [orgsResult, membersResult, reportsResult, noticesResult, candidateManagers, profilesResult, pendingManagersResult] = await Promise.all([
    db
      .from('organizations')
      .select('id, name, slug, team_code, color, created_at')
      .order('name'),
    db
      .from('organization_members')
      .select('id, organization_id, user_id, role, approval_status, created_at'),
    db
      .from('daily_reports')
      .select('id, organization_id, manager_id, file_url, file_name, report_date, created_at')
      .eq('report_date', todayStr),
    db
      .from('manager_notifications')
      .select('id, manager_id, organization_id, notified_at')
      .gte('notified_at', twentyFourHoursAgo)
      .order('notified_at', { ascending: false }),
    getCandidateManagers(),
    db
      .from('profiles')
      .select('id, full_name, username, email, role, approval_status, created_at, updated_at'),
    // Pending self-registered managers awaiting approval
    db
      .from('profiles')
      .select('id, full_name, username, email, created_at')
      .eq('role', 'manager')
      .eq('approval_status', 'pending')
      .order('created_at', { ascending: false }),
  ])

  const rawOrgs = orgsResult.data || []
  const rawMembers = (membersResult.data as unknown as MemberRecord[]) || []
  const rawReports = (reportsResult.data as DailyReportRecord[]) || []
  const rawNotices = (noticesResult.data as NotificationRecord[]) || []
  const rawProfiles = (profilesResult.data as ProfileData[]) || []

  const profilesMap = new Map<string, ProfileData>()
  rawProfiles.forEach((p) => {
    profilesMap.set(p.id, p)
  })

  const pendingManagers = (pendingManagersResult.data || []).map((p) => ({
    id: p.id,
    fullName: (p.full_name as string | null) || (p.username as string | null) || (p.email as string).split('@')[0],
    username: (p.username as string | null) || (p.email as string).split('@')[0],
    email: p.email as string,
    createdAt: p.created_at as string,
  }))

  const teams = rawOrgs.map((org) => {
    const orgMembers = rawMembers.filter((m) => m.organization_id === org.id)
    const isExcludedRole = (r: string) => r === 'super_admin' || r === 'owner'

    const managerMembers = orgMembers.filter(
      (m) => !isExcludedRole(m.role) && (m.role === 'manager' || m.role === 'admin')
    )

    const managerMember = managerMembers[0] || null

    let managerInfo = null
    if (managerMember) {
      const mgrId = managerMember.user_id
      const matchedProfile = profilesMap.get(mgrId) || managerMember.profile || null

      if (matchedProfile) {
        const orgManagerIds = new Set(managerMembers.map((m) => m.user_id))
        const todayReport =
          rawReports.find(
            (r) => r.organization_id === org.id && (r.manager_id === mgrId || orgManagerIds.has(r.manager_id))
          ) ||
          rawReports.find((r) => r.organization_id === org.id) ||
          rawReports.find((r) => r.manager_id === mgrId)

        const recentNotice = rawNotices.find(
          (n) => (n.manager_id === mgrId || orgManagerIds.has(n.manager_id)) && (!n.organization_id || n.organization_id === org.id)
        )

        managerInfo = {
          userId: mgrId,
          fullName: matchedProfile.full_name || matchedProfile.username || (matchedProfile.email ? matchedProfile.email.split('@')[0] : 'Manager'),
          username: matchedProfile.username || (matchedProfile.email ? matchedProfile.email.split('@')[0] : 'manager'),
          email: matchedProfile.email || '',
          hasUploadedToday: Boolean(todayReport),
          todayReport: todayReport
            ? {
                id: todayReport.id,
                fileUrl: todayReport.file_url,
                fileName: todayReport.file_name,
                createdAt: todayReport.created_at,
              }
            : null,
          isNotifiedToday: Boolean(recentNotice),
          lastNotifiedAt: recentNotice ? recentNotice.notified_at : null,
        }
      }
    }

    const employeeMembers = orgMembers
      .filter((m) => !isExcludedRole(m.role) && m.role === 'employee')
      .map((m) => {
        const prof = profilesMap.get(m.user_id) || m.profile || null
        return {
          id: m.id,
          userId: m.user_id,
          fullName: prof?.full_name || prof?.username || prof?.email?.split('@')[0] || 'Employee',
          username: prof?.username || prof?.email?.split('@')[0] || 'unknown',
          email: prof?.email || '',
          role: m.role,
          approvalStatus: m.approval_status || 'approved',
        }
      })

    const managerCount = managerInfo ? 1 : 0
    const totalCount = managerCount + employeeMembers.length

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      teamCode: org.team_code,
      color: org.color || '#3B82F6',
      createdAt: org.created_at,
      totalCount,
      manager: managerInfo,
      members: employeeMembers,
    }
  })

  return (
    <AdminDashboardClient
      teams={teams}
      candidateManagers={candidateManagers}
      pendingManagers={pendingManagers}
    />
  )
}
