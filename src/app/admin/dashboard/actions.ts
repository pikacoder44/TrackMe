'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { resolveUserSystemRole } from '@/lib/auth-rbac'
import { getManagerUnassignmentScope } from '@/lib/admin-dashboard'

import { createAdminClient } from '@/lib/supabase/admin'

async function assertSuperAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) throw new Error('Unauthorized')

  const { role } = await resolveUserSystemRole(supabase, user)
  if (role !== 'super_admin') {
    throw new Error('Forbidden: Super Admin access required.')
  }

  return { supabase, user }
}

/** Returns only real registered approved managers (tied to actual auth.users). */
export async function getCandidateManagers() {
  const { supabase } = await assertSuperAdmin()
  const adminClient = createAdminClient()
  const db = adminClient || supabase

  const { data, error } = await db
    .from('profiles')
    .select('id, full_name, username, email, role, approval_status')
    .eq('role', 'manager')
    .eq('approval_status', 'approved')
    .order('username')

  if (error || !data) {
    return []
  }

  return data.map((p) => ({
    id: p.id,
    username: p.username || (p.email ? p.email.split('@')[0] : 'manager'),
    fullName: p.full_name || p.username || (p.email ? p.email.split('@')[0] : 'Manager'),
    email: p.email || '',
  }))
}

export async function createTeamAction(formData: FormData) {
  const teamName = ((formData.get('teamName') as string) || '').trim()
  const teamColor = ((formData.get('teamColor') as string) || '#3B82F6').trim()
  const rawManager = (
    (formData.get('managerId') as string) ||
    (formData.get('managerUsername') as string) ||
    ''
  ).trim()

  if (!teamName) {
    return { error: 'Team name is required.' }
  }

  try {
    const { supabase } = await assertSuperAdmin()
    const adminClient = createAdminClient()
    const db = adminClient || supabase

    const teamCode = `TRACK-${Math.floor(1000 + Math.random() * 9000)}`
    const slug = teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

    const { data: newOrg, error: orgError } = await db
      .from('organizations')
      .insert({
        name: teamName,
        slug,
        team_code: teamCode,
        color: teamColor,
        require_approval: false,
      })
      .select('id, name, team_code, color')
      .single()

    if (orgError) {
      return { error: orgError.message }
    }

    if (rawManager && rawManager !== 'none' && newOrg) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawManager)

      let query = db
        .from('profiles')
        .select('id, username, email, role, approval_status')
      if (isUuid) {
        query = query.or(`id.eq.${rawManager},username.ilike.${rawManager},email.ilike.${rawManager}`)
      } else {
        query = query.or(`username.ilike.${rawManager},email.ilike.${rawManager}`)
      }

      const { data: managerProfile } = await query.maybeSingle()

      // Only assign if this is a real approved manager
      if (managerProfile && managerProfile.role === 'manager' && managerProfile.approval_status === 'approved') {
        await db.from('organization_members').upsert(
          {
            organization_id: newOrg.id,
            user_id: managerProfile.id,
            role: 'manager',
            approval_status: 'approved',
          },
          { onConflict: 'organization_id,user_id' }
        )
      }
    }

    revalidatePath('/admin/dashboard', 'page')
    revalidatePath('/admin/dashboard', 'layout')
    return { success: true, team: newOrg }
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : 'Failed to create team.',
    }
  }
}

export async function notifyManagerAction(managerId: string, organizationId: string) {
  if (!managerId) return { error: 'Manager ID is required.' }

  try {
    const { supabase } = await assertSuperAdmin()
    const adminClient = createAdminClient()
    const db = adminClient || supabase

    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

    const { data: recentNotice } = await db
      .from('manager_notifications')
      .select('id, notified_at')
      .eq('manager_id', managerId)
      .gte('notified_at', twentyFourHoursAgo)
      .order('notified_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (recentNotice) {
      const noticeDate = new Date(recentNotice.notified_at)
      const hoursRemaining = Math.max(
        1,
        24 - Math.floor((Date.now() - noticeDate.getTime()) / (1000 * 60 * 60))
      )
      return {
        error: `Manager was already notified today. Cool-down active (${hoursRemaining}h remaining).`,
      }
    }

    const { error: insertError } = await db
      .from('manager_notifications')
      .insert({
        manager_id: managerId,
        organization_id: organizationId,
      })

    if (insertError) {
      return { error: insertError.message }
    }

    revalidatePath('/admin/dashboard', 'page')
    revalidatePath('/admin/dashboard', 'layout')
    return { success: true, notifiedAt: new Date().toISOString() }
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : 'Failed to notify manager.',
    }
  }
}

export async function assignManagerToTeamAction(teamId: string, managerUsername: string) {
  const cleanIdentifier = (managerUsername || '').trim().toLowerCase()
  if (!teamId || !cleanIdentifier) {
    return { error: 'Team and Manager selection are required.' }
  }

  try {
    const { supabase } = await assertSuperAdmin()
    const adminClient = createAdminClient()
    const db = adminClient || supabase

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanIdentifier)

    let query = db
      .from('profiles')
      .select('id, username, email, role, approval_status')
    if (isUuid) {
      query = query.or(`id.eq.${cleanIdentifier},username.ilike.${cleanIdentifier},email.ilike.${cleanIdentifier}`)
    } else {
      query = query.or(`username.ilike.${cleanIdentifier},email.ilike.${cleanIdentifier}`)
    }

    const { data: managerProfile } = await query.maybeSingle()

    if (!managerProfile) {
      return { error: `Profile "${managerUsername}" not found. Please verify the selection.` }
    }

    // Only approved managers with real accounts may be assigned
    if (managerProfile.role !== 'manager' || managerProfile.approval_status !== 'approved') {
      return { error: 'Only approved managers can be assigned to a team.' }
    }

    const { error: upsertError } = await db.from('organization_members').upsert(
      {
        organization_id: teamId,
        user_id: managerProfile.id,
        role: 'manager',
        approval_status: 'approved',
      },
      { onConflict: 'organization_id,user_id' }
    )

    if (upsertError) {
      return { error: upsertError.message }
    }

    revalidatePath('/admin/dashboard', 'page')
    revalidatePath('/admin/dashboard', 'layout')
    return { success: true, message: 'Manager assigned successfully.' }
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : 'Failed to assign manager.',
    }
  }
}

export async function unassignManagerFromTeamAction(organizationId: string, userId: string) {
  if (!organizationId || !userId) {
    return { error: 'Team and Manager selection are required.' }
  }

  try {
    const { supabase } = await assertSuperAdmin()
    const adminClient = createAdminClient()
    const db = adminClient || supabase
    const scope = getManagerUnassignmentScope(organizationId, userId)

    const { data, error } = await db
      .from('organization_members')
      .delete()
      .match(scope)
      .select('id')
      .maybeSingle()

    if (error) return { error: error.message }
    if (!data) return { error: 'Manager assignment not found.' }

    revalidatePath('/admin/dashboard', 'page')
    revalidatePath('/admin/dashboard', 'layout')
    return { success: true }
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err.message : 'Failed to unassign manager.',
    }
  }
}

/** Approve a pending manager registration. */
export async function approveManagerAction(managerId: string) {
  if (!managerId) return { error: 'Manager ID is required.' }

  try {
    await assertSuperAdmin()
    const adminClient = createAdminClient()
    if (!adminClient) return { error: 'Admin client unavailable.' }

    const { error } = await adminClient
      .from('profiles')
      .update({ approval_status: 'approved' })
      .eq('id', managerId)
      .eq('role', 'manager')

    if (error) return { error: error.message }

    revalidatePath('/admin/dashboard', 'page')
    revalidatePath('/admin/dashboard', 'layout')
    return { success: true }
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : 'Failed to approve manager.' }
  }
}

/** Reject a pending manager registration. */
export async function rejectManagerAction(managerId: string) {
  if (!managerId) return { error: 'Manager ID is required.' }

  try {
    await assertSuperAdmin()
    const adminClient = createAdminClient()
    if (!adminClient) return { error: 'Admin client unavailable.' }

    const { error } = await adminClient
      .from('profiles')
      .update({ approval_status: 'rejected' })
      .eq('id', managerId)
      .eq('role', 'manager')

    if (error) return { error: error.message }

    revalidatePath('/admin/dashboard', 'page')
    revalidatePath('/admin/dashboard', 'layout')
    return { success: true }
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : 'Failed to reject manager.' }
  }
}
