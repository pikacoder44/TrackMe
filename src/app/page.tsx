import Link from "next/link";
import { ArrowRight, Puzzle } from "lucide-react";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { Avatar } from "@/components/ui/avatar";
import { createClient } from "@/lib/supabase/server";

const floor = [
  { name: "Maya Rivera", state: "work", ring: "ring-emerald-400/70" },
  { name: "Jonah Weiss", state: "work", ring: "ring-emerald-400/70" },
  { name: "Priya Nair", state: "break", ring: "ring-amber-400/70" },
  { name: "Leo Santos", state: "off", ring: "ring-slate-300/30" },
  { name: "Ana Costa", state: "work", ring: "ring-emerald-400/70" },
] as const;

/** Example data only: a picture of the manager and member screens. */
function HeroPreview() {
  const size = 2 * Math.PI * 54;
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-xl select-none lg:mx-0 lg:justify-self-end">
      <div className="animate-rise rounded-2xl border border-slate-200 bg-slate-100/40 p-5" style={{ "--i": 2 } as React.CSSProperties}>
        <div className="flex items-baseline justify-between">
          <p className="flex items-baseline gap-2">
            <span className="text-5xl font-semibold tabular-nums tracking-tight text-slate-950">3</span>
            <span className="text-sm text-slate-500">working now</span>
          </p>
          <span className="text-xs text-slate-500">Example data</span>
        </div>
        <ul className="mt-5 flex gap-4">
          {floor.map((p) => (
            <li key={p.name} className="text-center">
              <span className={`block rounded-full ring-2 ring-offset-2 ring-offset-[var(--rail-bg)] ${p.ring}`}>
                <Avatar name={p.name} size="md" />
              </span>
              <span className="mt-2 block text-xs text-slate-500">{p.name.split(" ")[0]}</span>
            </li>
          ))}
        </ul>
        <div className="mt-5 flex h-1.5 overflow-hidden rounded-full bg-slate-200">
          <span className="h-full w-3/5 bg-emerald-400" />
          <span className="h-full w-1/5 bg-amber-400" />
        </div>
      </div>

      <div className="animate-rise mt-4 ml-auto w-64 rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:-mr-6" style={{ "--i": 4 } as React.CSSProperties}>
        <div className="relative mx-auto size-36">
          <svg viewBox="0 0 120 120" className="size-full -rotate-90">
            <circle cx="60" cy="60" r="54" fill="none" strokeWidth="5" className="stroke-slate-200" />
            <circle cx="60" cy="60" r="54" fill="none" strokeWidth="5" strokeLinecap="round" strokeDasharray={size} strokeDashoffset={size * 0.38} className="stroke-emerald-400" />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-xs text-slate-500">Time on shift</span>
            <span className="font-mono text-xl tabular-nums text-slate-950">04:58:12</span>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 text-center text-sm">
          <span className="rounded-lg border border-slate-300 py-1.5 text-slate-700">Take a break</span>
          <span className="rounded-lg border border-rose-400/40 py-1.5 text-rose-300">Clock Out</span>
        </div>
      </div>
    </div>
  );
}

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
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <div className="rail relative">
        <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" aria-label="TrackMe home" className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-indigo-500 text-white">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="8" />
                <path d="M12 7.5V12l3 2" />
              </svg>
            </span>
            TrackMe
          </Link>
          <nav className="flex items-center gap-1">
            <Link href="/extension" className={linkClass}>Extension</Link>
            <Link href={user ? "/dashboard" : "/login"} className={linkClass}>
              {user ? "Dashboard" : "Sign in"}
            </Link>
            <ThemeToggle />
          </nav>
        </header>

        <section className="mx-auto grid max-w-6xl items-center gap-14 px-5 pb-24 pt-12 sm:px-8 md:pt-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16 lg:pb-32">
          <div>
            <h1 style={{ "--i": 1 } as React.CSSProperties} className="animate-rise max-w-xl text-5xl font-semibold leading-[1.05] tracking-tight text-slate-950 sm:text-6xl">
              Know how your team&apos;s day is going
            </h1>
            <p style={{ "--i": 2 } as React.CSSProperties} className="animate-rise mt-6 max-w-md text-lg leading-8 text-slate-600">
              Members clock in with one tap. Managers see who is working right now and review hours without the clutter.
            </p>
            <div style={{ "--i": 3 } as React.CSSProperties} className="animate-rise mt-9 flex flex-wrap items-center gap-3">
              <Link
                href={user ? "/dashboard" : "/register"}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--rail-bg)]"
              >
                {user ? "Go to dashboard" : "Get started"}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
              {!user && (
                <Link href="/login" className="inline-flex h-12 items-center justify-center rounded-lg border border-slate-300 px-6 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Sign in
                </Link>
              )}
            </div>
          </div>
          <HeroPreview />
        </section>
      </div>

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
              The TrackMe extension works in Chrome, Firefox, and Brave and keeps tracking even when you are offline.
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
          <Link href={user ? "/dashboard" : "/login"} className="hover:text-slate-900">
            {user ? "Dashboard" : "Sign in"}
          </Link>
        </div>
      </footer>
    </main>
  );
}
