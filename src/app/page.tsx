import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Puzzle,
  Clock,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { Avatar } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/ui/status-badge";
import { createClient } from "@/lib/supabase/server";

const previewRows = [
  { name: "Maya Rivera", detail: "Using Figma", time: "03:42:10", status: "work" },
  { name: "Jonah Weiss", detail: "Using VS Code", time: "01:15:48", status: "work" },
  { name: "Priya Nair", detail: "Back in 10 min", time: "05:02:31", status: "break" },
  { name: "Leo Santos", detail: "Not clocked in", time: "", status: "off" },
] as const;

function ProductPreview() {
  return (
    <div
      aria-hidden="true"
      className="animate-rise relative mx-auto w-full max-w-lg select-none"
      style={{ "--i": 3 } as React.CSSProperties}
    >
      <div className="absolute -inset-6 -z-10 rounded-[2.5rem] bg-linear-to-br from-indigo-200/60 via-sky-100/40 to-transparent blur-2xl dark:from-indigo-500/20 dark:via-sky-500/10" />
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xl shadow-slate-900/10 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-1.5 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          <span className="size-2.5 rounded-full bg-slate-200 dark:bg-slate-700" />
          <span className="size-2.5 rounded-full bg-slate-200 dark:bg-slate-700" />
          <span className="size-2.5 rounded-full bg-slate-200 dark:bg-slate-700" />
          <span className="ml-3 text-xs text-slate-400">Team overview · Example</span>
        </div>

        <div className="grid grid-cols-3 gap-3 p-4">
          {[
            ["Working now", "2 / 4"],
            ["Hours today", "9h 20m"],
            ["Needs attention", "1"],
          ].map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60"
            >
              <p className="text-[11px] text-slate-500">{label}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">
                {value}
              </p>
            </div>
          ))}
        </div>

        <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
          {previewRows.map((row, index) => (
            <li
              key={row.name}
              style={{ "--i": index + 5 } as React.CSSProperties}
              className="animate-rise flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={row.name} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {row.name}
                  </p>
                  <p className="truncate text-xs text-slate-500">{row.detail}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {row.time && (
                  <span className="font-mono text-xs tabular-nums text-slate-500">
                    {row.time}
                  </span>
                )}
                <StatusBadge
                  dot
                  live={row.status === "work"}
                  tone={
                    row.status === "work"
                      ? "success"
                      : row.status === "break"
                        ? "warning"
                        : "neutral"
                  }
                >
                  {row.status === "work"
                    ? "Working"
                    : row.status === "break"
                      ? "On break"
                      : "Offline"}
                </StatusBadge>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const roles = [
  {
    icon: Clock,
    title: "Members",
    description:
      "Clock in with one tap, take breaks, and see your own work history.",
    points: ["Live shift timer", "Break tracking", "Personal history"],
  },
  {
    icon: Users,
    title: "Managers",
    description:
      "See who is working right now, review hours, and invite people to your team.",
    points: ["Live team view", "Hours approvals", "Team Codes"],
  },
  {
    icon: ShieldCheck,
    title: "Admins",
    description:
      "Approve new managers, set up teams, and check that daily reports are in.",
    points: ["Manager approvals", "Team setup", "Daily reports"],
  },
];

const steps = [
  {
    icon: UserCheck,
    title: "Set up your workspace",
    description: "An admin creates teams and approves managers.",
  },
  {
    icon: Users,
    title: "Invite your team",
    description: "Managers share a Team Code. Members join in a minute.",
  },
  {
    icon: BarChart3,
    title: "Track and review",
    description: "Members clock in. Managers see hours and activity at a glance.",
  },
];

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="min-h-screen overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Link
          href="/"
          aria-label="TrackMe home"
          className="group flex items-center gap-2 text-lg font-semibold tracking-tight"
        >
          <span className="inline-flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white transition-transform duration-200 group-hover:rotate-6">
            T
          </span>
          TrackMe
        </Link>
        <nav className="flex items-center gap-2">
          <Link
            href="/extension"
            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-900"
          >
            Extension
          </Link>
          <Link
            href={user ? "/dashboard" : "/login"}
            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-900"
          >
            {user ? "Dashboard" : "Sign In"}
          </Link>
          <ThemeToggle />
        </nav>
      </header>

      <section className="mx-auto grid max-w-6xl items-center gap-14 px-5 pb-20 pt-12 sm:px-8 md:grid-cols-[1.05fr_.95fr] md:pb-28 md:pt-20">
        <div>
          <span className="animate-rise inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-sm font-medium text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300">
            <span className="size-1.5 rounded-full bg-indigo-500" />
            Work tracking for teams
          </span>

          <h1
            style={{ "--i": 1 } as React.CSSProperties}
            className="animate-rise mt-5 max-w-xl text-4xl font-semibold leading-[1.1] tracking-tight sm:text-6xl"
          >
            Know how your team&apos;s day is going.
          </h1>

          <p
            style={{ "--i": 2 } as React.CSSProperties}
            className="animate-rise mt-5 max-w-lg text-base leading-7 text-slate-600 sm:text-lg sm:leading-8"
          >
            Members clock in with one tap. Managers see who is working right
            now and review hours without the clutter.
          </p>

          <div
            style={{ "--i": 3 } as React.CSSProperties}
            className="animate-rise mt-8 flex flex-wrap items-center gap-3"
          >
            <Link
              href={user ? "/dashboard" : "/register"}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 text-base font-semibold text-white shadow-sm transition-all hover:bg-indigo-500 hover:shadow-lg hover:shadow-indigo-600/20 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
            >
              {user ? "Go to dashboard" : "Get Started"}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
            {!user && (
              <Link
                href="/login"
                className="inline-flex h-12 items-center justify-center rounded-xl border border-slate-200 bg-white px-6 text-base font-semibold text-slate-800 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
              >
                Sign In
              </Link>
            )}
          </div>
        </div>

        <ProductPreview />
      </section>

      <section className="border-y border-slate-200/80 bg-white px-5 py-16 sm:px-8 sm:py-20 dark:border-slate-800 dark:bg-slate-900/40">
        <div className="mx-auto max-w-6xl">
          <div className="mb-10 max-w-xl">
            <p className="mb-2 text-sm font-medium text-indigo-600 dark:text-indigo-300">
              One workspace, clear roles
            </p>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
              Everyone sees what they need.
            </h2>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {roles.map((role, index) => (
              <article
                key={role.title}
                style={{ "--i": index } as React.CSSProperties}
                className="animate-rise lift rounded-2xl border border-slate-200/80 bg-slate-50/60 p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="mb-4 inline-flex size-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <role.icon aria-hidden="true" className="size-5" />
                </span>
                <h3 className="text-lg font-semibold">{role.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  {role.description}
                </p>
                <ul className="mt-4 space-y-1.5 text-sm text-slate-600">
                  {role.points.map((point) => (
                    <li key={point} className="flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-indigo-400" />
                      {point}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="px-5 py-16 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-6xl">
          <h2 className="mb-10 text-3xl font-semibold tracking-tight sm:text-4xl">
            Up and running in three steps.
          </h2>
          <ol className="grid gap-5 md:grid-cols-3">
            {steps.map((step, index) => (
              <li
                key={step.title}
                className="flex gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white dark:bg-slate-100 dark:text-slate-900">
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-slate-600">
                    {step.description}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <div className="mt-12 flex flex-col items-start justify-between gap-5 rounded-3xl bg-slate-900 p-8 text-white sm:flex-row sm:items-center sm:p-10 dark:bg-slate-800">
            <div>
              <h3 className="text-2xl font-semibold tracking-tight">
                Track from your browser.
              </h3>
              <p className="mt-1.5 max-w-md text-sm leading-6 text-slate-300">
                The TrackMe extension works in Chrome, Firefox, and Brave and
                keeps tracking even when you are offline.
              </p>
            </div>
            <Link
              href="/extension"
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
            >
              <Puzzle aria-hidden="true" className="size-4" />
              Get the extension
            </Link>
          </div>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-8 text-sm text-slate-500 sm:px-8">
        <span className="font-semibold text-slate-900">TrackMe</span>
        <div className="flex items-center gap-5">
          <Link href="/extension" className="hover:text-slate-900">
            Extension
          </Link>
          {user ? (
            <Link href="/dashboard" className="hover:text-slate-900">
              Dashboard
            </Link>
          ) : (
            <Link href="/login" className="hover:text-slate-900">
              Sign In
            </Link>
          )}
        </div>
      </footer>
    </main>
  );
}
