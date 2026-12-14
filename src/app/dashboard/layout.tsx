import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logout } from '@/app/auth/actions'
import { Button } from '@/components/ui/button'
import { DashboardNav } from '@/components/dashboard/dashboard-nav'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const adminSupabase = createAdminClient() || supabase

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // Check profile for pending manager gate (bypass RLS with admin client)
  const { data: profile } = await adminSupabase
    .from('profiles')
    .select('full_name, email, role, approval_status')
    .eq('id', user.id)
    .maybeSingle()

  // Pending manager gate: block all dashboard access until Super Admin approves
  if (profile?.role === 'manager' && profile?.approval_status !== 'approved') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/20 p-4">
        <div className="w-full max-w-md space-y-4">
          <div className="rounded-xl border bg-card p-8 shadow-lg space-y-4 text-center">
            <div className="mx-auto h-14 w-14 rounded-full bg-amber-100 flex items-center justify-center">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className="h-7 w-7 text-amber-600"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
                />
              </svg>
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-bold tracking-tight">
                {profile.approval_status === 'rejected'
                  ? 'Account Not Approved'
                  : 'Account Pending Approval'}
              </h1>
              <p className="text-sm text-muted-foreground">
                {profile.approval_status === 'rejected'
                  ? 'Your manager account application was not approved. Please contact your administrator.'
                  : 'Your manager account is awaiting Super Admin verification and team assignment. You will be notified once approved.'}
              </p>
              <p className="text-xs text-muted-foreground pt-1">
                Signed in as <span className="font-medium">{user.email}</span>
              </p>
            </div>
            <form action={logout}>
              <Button variant="outline" size="sm" type="submit" className="w-full">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </div>
    )
  }

  const { data: membershipsData } = await adminSupabase
    .from('organization_members')
    .select('*, organization:organizations(*)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)

  interface MembershipWithOrg {
    role: 'owner' | 'admin' | 'manager' | 'employee'
    organization: {
      id: string
      name: string
    } | null
  }

  const typedMemberships = (membershipsData as unknown as MembershipWithOrg[]) || []
  const currentMembership = typedMemberships[0] || null
  const currentOrg = currentMembership?.organization

  return (
    <div className="flex min-h-screen bg-muted/20">
      <aside className="w-64 border-r bg-background flex flex-col justify-between p-4">
        <div className="space-y-6">
          <div className="flex items-center gap-2 px-2 py-1">
            <div className="h-7 w-7 rounded-lg bg-primary text-primary-foreground flex items-center justify-center font-bold text-sm">
              T
            </div>
            <span className="font-semibold text-lg tracking-tight">TrackMe</span>
          </div>

          <div className="p-3 bg-muted/50 rounded-lg space-y-1">
            <p className="text-xs text-muted-foreground uppercase font-medium tracking-wider">
              Organization
            </p>
            <p className="font-medium text-sm truncate">
              {currentOrg?.name ?? 'No Organization'}
            </p>
            {currentMembership?.role && (
              <span className="inline-block text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-primary/10 text-primary">
                {currentMembership.role}
              </span>
            )}
          </div>

          <DashboardNav userRole={currentMembership?.role} />
        </div>

        <div className="border-t pt-4 space-y-3">
          <div className="px-2">
            <p className="text-sm font-medium truncate">
              {profile?.full_name || user.email?.split('@')[0]}
            </p>
            <p className="text-xs text-muted-foreground truncate">{user.email}</p>
          </div>
          <form action={logout}>
            <Button variant="outline" size="sm" type="submit" className="w-full">
              Sign out
            </Button>
          </form>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b bg-background px-6 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
            Manager Hub
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-muted text-foreground border border-border/60 truncate max-w-xs">
            {user.email}
          </span>
        </header>
        <main className="flex-1 p-6 overflow-y-auto">{children}</main>
      </div>
    </div>
  )
}
