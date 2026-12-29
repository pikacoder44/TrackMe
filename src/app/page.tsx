import Link from "next/link";
import { BrandLogo } from "@/components/ui/brand-mark";
import { ArrowRight, Puzzle } from "lucide-react";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { HeroStage } from "@/components/landing/hero-stage";
import { WalkthroughVideo } from "@/components/landing/walkthrough-video";
import { createClient } from "@/lib/supabase/server";

const roles = [
  {
    title: "Members",
    description: "Clock in with one tap, take breaks, and see your own work history.",
    points: ["Live shift timer", "Break tracking", "Personal history"],
  },
  {
    title: "Managers",
    description: "See who is working right now, review hours, and invite people to your team.",
    points: ["Live team view", "Hours approvals", "Team Codes"],
  },
  {
    title: "Admins",
    description: "Approve new managers, set up teams, and check that daily reports are in.",
    points: ["Manager approvals", "Team setup", "Daily reports"],
  },
];

const steps = [
  { title: "Set up your workspace", description: "An admin creates teams and approves managers." },
  { title: "Invite your team", description: "Managers share a Team Code. Members join in a minute." },
  { title: "Track and review", description: "Members clock in. Managers see hours and activity at a glance." },
];

const linkClass =
  "whitespace-nowrap rounded-md px-3 py-2 text-sm text-slate-600 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="relative isolate overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60rem_32rem_at_50%_-8%,color-mix(in_oklch,var(--brand)_26%,transparent),transparent)]" />
        <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" aria-label="TrackMe home" className="flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <BrandLogo />
          </Link>
          <nav className="flex items-center gap-1">
            <Link href="/extension" className={linkClass}>Extension</Link>
            <Link href={user ? "/dashboard" : "/login"} className={linkClass}>
              {user ? "Dashboard" : "Sign in"}
            </Link>
            <ThemeToggle />
          </nav>
        </header>

        <section className="mx-auto max-w-6xl px-5 pb-20 pt-10 text-center sm:px-8 md:pt-12 lg:pb-28">
          <h1 style={{ "--i": 1 } as React.CSSProperties} className="animate-rise mx-auto max-w-4xl text-balance text-4xl font-semibold leading-[1.08] tracking-tight text-slate-950 sm:text-6xl lg:text-[3.5rem]">
            Your team&apos;s time.
            <span className="block text-accent-foreground">Clear. Connected. Accountable.</span>
          </h1>
          <p style={{ "--i": 2 } as React.CSSProperties} className="animate-rise mx-auto mt-6 max-w-xl text-balance text-lg leading-8 text-slate-600">
            Track work hours, manage attendance, review timesheets, and understand your team&apos;s productivity, all in one place.
          </p>
          <div style={{ "--i": 3 } as React.CSSProperties} className="animate-rise mt-9 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={user ? "/dashboard" : "/register"}
              className="gloss inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {user ? "Go to dashboard" : "Get started free"}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
            {!user && (
              <Link href="/login" className="inline-flex h-12 items-center justify-center rounded-lg border border-slate-300 bg-card/60 px-6 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Sign in
              </Link>
            )}
          </div>
          <div style={{ "--px": "36px" } as React.CSSProperties} className="parallax-scroll">
            <HeroStage />
          </div>
        </section>
      </div>

      <WalkthroughVideo />

      <section className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-6xl">
          <h2 className="max-w-xl text-3xl font-semibold tracking-tight">Everyone sees what they need</h2>
          <div className="mt-12 divide-y divide-slate-200 border-y border-slate-200">
            {roles.map((role, index) => (
              <article key={role.title} className="grid gap-6 py-8 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1.4fr)] md:items-start md:gap-10">
                <h3 className="flex items-baseline gap-3 text-xl font-medium">
                  <span className="font-mono text-sm text-slate-500">{String(index + 1).padStart(2, "0")}</span>
                  {role.title}
                </h3>
                <p className="max-w-lg text-base leading-7 text-slate-600">{role.description}</p>
                <ul className="flex flex-wrap gap-2">
                  {role.points.map((point) => (
                    <li key={point} className="rounded-full border border-slate-200 bg-card px-3 py-1 text-sm text-slate-600">{point}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-slate-200 bg-card px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-3xl font-semibold tracking-tight">Up and running in three steps</h2>
          <ol className="mt-12 grid gap-8 md:grid-cols-3">
            {steps.map((step, index) => (
              <li key={step.title}>
                <span aria-hidden="true" className="text-5xl font-semibold tabular-nums text-slate-300">{index + 1}</span>
                <h3 className="mt-3 text-lg font-medium">{step.title}</h3>
                <p className="mt-1 max-w-xs text-sm leading-6 text-slate-600">{step.description}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="px-5 py-20 sm:px-8">
        <div className="rail mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 rounded-2xl border border-slate-200 p-8 sm:flex-row sm:items-center sm:p-10">
          <div>
            <h3 className="text-2xl font-semibold tracking-tight text-slate-950">Track from your browser</h3>
            <p className="mt-2 max-w-md text-sm leading-6 text-slate-600">
              The TrackMe extension works in Chrome, Firefox and Brave, and keeps tracking even when you are offline.
            </p>
          </div>
          <Link
            href="/extension"
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--rail-bg)]"
          >
            <Puzzle aria-hidden="true" className="size-4" />
            Get the extension
          </Link>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-8 text-sm text-slate-500 sm:px-8">
        <span className="font-medium text-slate-900">TrackMe</span>
        <div className="flex items-center gap-5">
          <Link href="/extension" className="hover:text-slate-900">Extension</Link>
          <Link href="/privacy" className="hover:text-slate-900">Privacy</Link>
          <Link href={user ? "/dashboard" : "/login"} className="hover:text-slate-900">
            {user ? "Dashboard" : "Sign in"}
          </Link>
        </div>
      </footer>
    </main>
  );
}
