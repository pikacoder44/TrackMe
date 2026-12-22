import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { BrowserSteps } from '@/components/install/browser-steps'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'

export default async function InstallPage(props: {
  searchParams?: Promise<{ registered?: string }>
}) {
  const searchParams = await props.searchParams
  const isRegistered = searchParams?.registered === 'true'

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <header className="border-b bg-background sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <ArrowLeft className="h-4 w-4 text-muted-foreground" />
            <div className="h-7 w-7 rounded-lg bg-primary text-primary-foreground flex items-center justify-center font-semibold text-sm">
              T
            </div>
            <span className="font-semibold text-base tracking-tight">TrackMe</span>
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/login">
              <Button variant="ghost" size="sm">
                Login
              </Button>
            </Link>
            <Link href="/register">
              <Button size="sm">Register</Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto px-6 py-12 space-y-8 w-full">
        {isRegistered && (
          <div className="p-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-950 dark:text-emerald-200 flex items-start gap-3 ">
            <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400 mt-0.5 shrink-0" />
            <div className="space-y-1">
              <p className="font-semibold text-sm">Account created. Waiting for approval</p>
              <p className="text-xs text-emerald-800/90 dark:text-emerald-300">
                 Your manager needs to approve your access. Follow the instructions below to install the extension now so you are ready to clock in immediately upon approval.
              </p>
            </div>
          </div>
        )}

        <div className="space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Install the TrackMe Browser Extension</h1>
          <p className="max-w-2xl text-base leading-7 text-slate-600">
            The extension runs inside your browser and tracks your activity during a shift. Pick your browser and follow the steps.
          </p>
        </div>

        <BrowserSteps />

        <div className="p-6 rounded-lg border bg-card flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="space-y-1 text-center sm:text-left">
            <p className="font-semibold text-sm">Need to register your employee account?</p>
            <p className="text-xs text-muted-foreground">Make sure you have your organization&apos;s Secret Team Code handy.</p>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/register">
              <Button size="sm">Register account</Button>
            </Link>
            <Link href="/login">
              <Button variant="outline" size="sm">Sign in</Button>
            </Link>
          </div>
        </div>
      </main>
    </div>
  )
}
