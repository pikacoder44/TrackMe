import { AuthSplit } from "@/components/ui/auth-aside";
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { RATE_LIMITS, ipCheck, withinRateLimits } from '@/lib/rate-limit'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ArrowRight, Building2, CheckCircle2, AlertCircle } from 'lucide-react'

interface JoinPageProps {
  params: Promise<{ team_code: string }>
}

export default async function JoinPage({ params }: JoinPageProps) {
  const { team_code } = await params
  const cleanCode = (team_code || '').trim().toUpperCase()

  const supabase = await createClient()

  // The Team Code check is server-only and rate limited, so the page cannot be
  // used to guess codes.
  const admin = createAdminClient()
  const limit = await withinRateLimits(admin, [
    await ipCheck('teamcode', RATE_LIMITS.teamCodePerIp),
  ])
  const { data: verifiedOrgs } =
    admin && limit.allowed
      ? await admin.rpc('verify_team_code', { p_team_code: cleanCode })
      : { data: null }
  const verifiedOrg = Array.isArray(verifiedOrgs) && verifiedOrgs.length > 0 ? verifiedOrgs[0] : null

  const { data: org } = verifiedOrg && admin
    ? await admin
        .from('organizations')
        .select('id, name, slug, require_approval')
        .eq('id', verifiedOrg.organization_id)
        .maybeSingle()
    : { data: null }

  if (!org) {
    return (
      <AuthSplit title="You have been invited to a team">
        <Card className="w-full max-w-md  border-slate-200">
          <CardHeader className="space-y-2 text-center">
            <div className="mx-auto size-10 rounded-md bg-destructive/10 text-destructive flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <CardTitle className="text-xl font-semibold">Invalid Team Link</CardTitle>
            <CardDescription className="text-sm">
              The team join code <code className="font-mono font-semibold text-foreground">{cleanCode}</code> was not found or has been revoked by the manager.
            </CardDescription>
          </CardHeader>
          <CardFooter className="flex flex-col gap-2 pt-2">
            <Link href="/register" className="w-full">
              <Button className="w-full">Use another code</Button>
            </Link>
            <Link href="/login" className="w-full">
              <Button variant="outline" className="w-full">Back to login</Button>
            </Link>
          </CardFooter>
        </Card>
      </AuthSplit>
    )
  }

  const {
    data: { user },
  } = await supabase.auth.getUser()

  return (
    <AuthSplit title="Join your team on TrackMe" aside="Clock in, take breaks and see your own hours.">

      <Card className="w-full max-w-lg  border-slate-200 bg-card">
        <CardHeader className="space-y-3 text-center">
          <div className="mx-auto size-10 rounded-md bg-muted text-slate-700 flex items-center justify-center">
            <Building2 className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <CardTitle className="text-xl font-semibold tracking-tight pt-1">
              Join {org.name}
            </CardTitle>
            <CardDescription className="text-sm">
              You were invited to track your work with {org.name}.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pb-4">
          <div className="p-4 rounded-lg bg-muted/40 border border-border/80 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground font-medium">Team Code</span>
              <span className="font-mono text-sm text-foreground">
                {cleanCode}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs pt-1 border-t border-border/40">
              <span className="text-muted-foreground font-medium">Joining</span>
              <span className={`inline-flex items-center gap-1 font-semibold ${org.require_approval ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                {org.require_approval ? (
                  <>Manager approval needed</>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Instant access
                  </>
                )}
              </span>
            </div>
          </div>

          <div className="text-xs text-muted-foreground leading-relaxed">
            Joining lets your team managers see your activity and review your hours.
          </div>
        </CardContent>

        <CardFooter className="flex flex-col gap-3 pt-2">
          {user ? (
            <Link href={`/register?code=${cleanCode}`} className="w-full">
              <Button className="w-full h-11 text-sm font-medium">
                Continue
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          ) : (
            <>
              <Link href={`/register?code=${cleanCode}`} className="w-full">
                <Button className="w-full h-11 text-sm font-medium">
                  Create account with this team
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </Link>
              <Link href={`/login`} className="w-full">
                <Button variant="outline" className="w-full h-11 text-sm">
                  Already have an account? Sign in
                </Button>
              </Link>
            </>
          )}

          <p className="text-xs text-muted-foreground text-center">
            <Link href="/" className="hover:text-foreground transition-colors">
              Back to TrackMe Home
            </Link>
          </p>
        </CardFooter>
      </Card>
    </AuthSplit>
  )
}
