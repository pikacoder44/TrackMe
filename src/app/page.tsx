import Link from "next/link";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";

function StopwatchMascot() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 180 190"
      className="h-36 w-36 sm:h-44 sm:w-44"
      fill="none"
    >
      <path
        d="M72 12h36v17H72z"
        fill="#fb923c"
        stroke="#0f172a"
        strokeWidth="5"
      />
      <path
        d="M84 23V10h13v13"
        stroke="#0f172a"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <circle
        cx="90"
        cy="101"
        r="68"
        fill="#fde047"
        stroke="#0f172a"
        strokeWidth="6"
      />
      <circle
        cx="90"
        cy="101"
        r="51"
        fill="#fffdf5"
        stroke="#0f172a"
        strokeWidth="4"
      />
      <path
        d="M90 63v40l27 17"
        stroke="#0f172a"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx="90"
        cy="101"
        r="7"
        fill="#fb7185"
        stroke="#0f172a"
        strokeWidth="3"
      />
      <path
        d="M54 68l-7-7m79 7 7-7"
        stroke="#0f172a"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        d="M58 141c9 12 21 18 32 18s24-6 32-18"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle cx="70" cy="112" r="4" fill="#0f172a" />
      <circle cx="110" cy="112" r="4" fill="#0f172a" />
      <path
        d="M142 39l8-10m4 23 12-3"
        stroke="#fb7185"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MemberIllustration() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 160 110"
      className="h-24 w-36"
      fill="none"
    >
      <rect
        x="39"
        y="22"
        width="83"
        height="70"
        rx="8"
        fill="#fffdf5"
        stroke="#0f172a"
        strokeWidth="4"
      />
      <path
        d="M59 22v-8h43v8"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle
        cx="80"
        cy="58"
        r="22"
        fill="#a7f3d0"
        stroke="#0f172a"
        strokeWidth="4"
      />
      <path
        d="M80 44v15l10 6"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M28 52h15m-7-7 7 7-7 7"
        stroke="#fb7185"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M132 50h-15m7-7-7 7 7 7"
        stroke="#fb7185"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M61 99h38"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ManagerIllustration() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 160 110"
      className="h-24 w-36"
      fill="none"
    >
      <rect
        x="22"
        y="23"
        width="116"
        height="68"
        rx="9"
        fill="#fffdf5"
        stroke="#0f172a"
        strokeWidth="4"
      />
      <path
        d="M42 70c0-9 7-16 16-16s16 7 16 16v5H42v-5Z"
        fill="#7dd3fc"
        stroke="#0f172a"
        strokeWidth="3"
      />
      <circle
        cx="58"
        cy="44"
        r="9"
        fill="#fde047"
        stroke="#0f172a"
        strokeWidth="3"
      />
      <path
        d="M85 51h34m-34 12h25"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle
        cx="116"
        cy="78"
        r="17"
        fill="#fb7185"
        stroke="#0f172a"
        strokeWidth="4"
      />
      <path
        d="M116 69v18m-9-9h18"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M80 97v7m-13 0h26"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AdminIllustration() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 160 110"
      className="h-24 w-36"
      fill="none"
    >
      <path
        d="M32 34h67l18 18v41H32z"
        fill="#fffdf5"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <path
        d="M99 34v19h18"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <path
        d="M48 61h43M48 73h27"
        stroke="#0f172a"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle
        cx="112"
        cy="78"
        r="24"
        fill="#a7f3d0"
        stroke="#0f172a"
        strokeWidth="4"
      />
      <path
        d="m101 78 8 8 15-17"
        stroke="#0f172a"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m43 23 5-9 5 9m47 2 4-7 5 7"
        stroke="#fb7185"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const roles = [
  {
    title: "Members",
    description: "Clock in with one tap and review your work history.",
    className: "bg-emerald-200 dark:bg-emerald-950/60",
    illustration: <MemberIllustration />,
  },
  {
    title: "Managers",
    description: "See who is working now and invite people to your team.",
    className: "bg-sky-200 dark:bg-sky-950/60",
    illustration: <ManagerIllustration />,
  },
  {
    title: "Admins",
    description: "Approve managers and create teams for your workspace.",
    className: "bg-rose-200 dark:bg-rose-950/60",
    illustration: <AdminIllustration />,
  },
];

export default function HomePage() {
  return (
    <main className="min-h-screen overflow-hidden bg-background text-foreground">
      <style>{`
        @keyframes trackme-bob { 0%, 100% { transform: translateY(0) rotate(-2deg); } 50% { transform: translateY(-9px) rotate(2deg); } }
        @keyframes trackme-tick { 0%, 100% { transform: rotate(-4deg); } 50% { transform: rotate(4deg); } }
        @keyframes trackme-pop { from { transform: scale(.96); } to { transform: scale(1); } }
        .trackme-bob { animation: trackme-bob 2.8s ease-in-out infinite; }
        .trackme-tick { transform-origin: 50% 50%; animation: trackme-tick 1.4s ease-in-out infinite; }
        .trackme-pop { animation: trackme-pop .5s ease-out both; }
        .clock-preview-on { display: none; }
        #clock-preview:checked + label .clock-preview-off { display: none; }
        #clock-preview:checked + label .clock-preview-on { display: inline; }
        @media (prefers-reduced-motion: reduce) { .trackme-bob, .trackme-tick, .trackme-pop { animation: none !important; } }
      `}</style>

      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Link
          href="/"
          aria-label="TrackMe home"
          className="flex items-center gap-2 font-black text-xl"
        >
          <span className="flex size-9 items-center justify-center rounded-xl border-2 border-slate-950 bg-yellow-300 text-slate-950 shadow-[2px_2px_0px_#0f172a] dark:border-slate-500 dark:shadow-[2px_2px_0px_#334155]">
            T
          </span>
          TrackMe
        </Link>
        <nav className="flex items-center gap-3">
          <Link
            href="/dashboard"
            className="hidden rounded-lg px-3 py-2 text-sm font-bold hover:bg-muted sm:inline-flex"
          >
            Dashboard
          </Link>
          <ThemeToggle />
        </nav>
      </header>

      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-9 sm:px-8 md:grid-cols-[1.05fr_.95fr] md:gap-6 md:pb-24 md:pt-14">
        <div className="relative z-10">
          <p className="mb-4 inline-flex rotate-[-2deg] items-center rounded-lg border-2 border-slate-950 bg-yellow-300 px-3 py-1.5 text-sm font-extrabold text-slate-950 shadow-[3px_3px_0px_#0f172a] dark:border-slate-500 dark:shadow-[3px_3px_0px_#334155]">
            A calmer way to track work
          </p>
          <h1 className="max-w-xl text-5xl font-black leading-[1.04] text-foreground sm:text-6xl">
            Simple time tracking for teams.
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-8 text-muted-foreground">
            Clock in with one tap, see who is working right now, and review work
            hours without the clutter.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-4">
            <Link
              href="/register"
              className="inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-slate-950 bg-rose-400 px-6 font-extrabold text-slate-950 shadow-[4px_4px_0px_#0f172a] transition-transform hover:-translate-y-0.5 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none dark:border-slate-500 dark:shadow-[4px_4px_0px_#334155]"
            >
              Get Started
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-slate-950 bg-card px-6 font-extrabold text-foreground shadow-[4px_4px_0px_#0f172a] transition-transform hover:-translate-y-0.5 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none dark:border-slate-500 dark:shadow-[4px_4px_0px_#334155]"
            >
              Sign In
            </Link>
          </div>
        </div>

        <div className="relative flex min-h-[330px] items-center justify-center md:min-h-[390px]">
          <div
            aria-hidden="true"
            className="absolute right-8 top-8 h-48 w-48 rotate-6 rounded-[2rem] border-2 border-slate-950 bg-sky-300 dark:border-slate-500 dark:bg-sky-900/70"
          />
          <div className="trackme-bob absolute left-2 top-1 z-10 sm:left-4">
            <StopwatchMascot />
          </div>
          <div className="trackme-pop relative z-20 mt-20 w-full max-w-[330px] rotate-[2deg] rounded-2xl border-2 border-slate-950 bg-card p-5 text-foreground shadow-[6px_6px_0px_#0f172a] dark:border-slate-500 dark:shadow-[6px_6px_0px_#334155] sm:ml-16 sm:mt-24">
            <div className="mb-5 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wide text-muted-foreground">
                Clock preview
              </span>
              <span className="flex items-center gap-1.5 rounded-full border-2 border-slate-950 bg-emerald-200 px-2.5 py-1 text-xs font-extrabold text-slate-950 dark:border-slate-500 dark:bg-emerald-900 dark:text-emerald-100">
                <span className="size-2 rounded-full bg-emerald-600 dark:bg-emerald-300" />
                Ready
              </span>
            </div>
            <div className="mb-5 flex items-center gap-3">
              <div className="flex size-11 items-center justify-center rounded-xl border-2 border-slate-950 bg-yellow-300 text-xl dark:border-slate-500">
                ☀
              </div>
              <div>
                <p className="font-extrabold">Today&apos;s work</p>
                <p className="text-sm text-muted-foreground">
                  A simple running total
                </p>
              </div>
            </div>
            <div className="trackme-tick mb-5 rounded-xl border-2 border-slate-950 bg-slate-100 px-4 py-3 text-center font-mono text-3xl font-black tracking-wider text-slate-950 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100">
              02:14:08
            </div>
            <input
              id="clock-preview"
              type="checkbox"
              className="peer sr-only"
              aria-label="Toggle clock preview"
            />
            <label
              htmlFor="clock-preview"
              className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border-2 border-slate-950 bg-emerald-300 font-extrabold text-slate-950 shadow-[3px_3px_0px_#0f172a] transition-transform hover:-translate-y-0.5 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-slate-950 dark:border-slate-500 dark:bg-emerald-800 dark:text-white dark:shadow-[3px_3px_0px_#334155] dark:peer-focus-visible:outline-white"
            >
              <span className="clock-preview-off">Clock In</span>
              <span className="clock-preview-on">Clocked In</span>
            </label>
          </div>
          <span
            aria-hidden="true"
            className="absolute bottom-4 right-4 rotate-6 text-4xl font-black text-rose-400"
          >
            ✳
          </span>
        </div>
      </section>

      <section className="border-t-2 border-dashed border-slate-300 bg-muted/40 px-5 py-14 dark:border-slate-700 sm:px-8 sm:py-16">
        <div className="mx-auto max-w-6xl">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="mb-2 text-sm font-extrabold text-rose-500">
                One team, clear roles
              </p>
              <h2 className="text-3xl font-black sm:text-4xl">
                Everyone knows what to do.
              </h2>
            </div>
            <p className="max-w-sm text-sm leading-6 text-muted-foreground">
              Track work, check team activity, and manage access from one shared
              workspace.
            </p>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {roles.map((role) => (
              <article
                key={role.title}
                className={`rounded-2xl border-2 border-slate-950 p-5 shadow-[4px_4px_0px_#0f172a] dark:border-slate-500 dark:shadow-[4px_4px_0px_#334155] ${role.className}`}
              >
                <div className="mb-2 flex min-h-24 items-center justify-center">
                  {role.illustration}
                </div>
                <h3 className="text-xl font-black">{role.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-800 dark:text-slate-200">
                  {role.description}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-muted-foreground sm:px-8">
        <span className="font-bold text-foreground">TrackMe</span>
        <Link href="/dashboard" className="font-semibold hover:text-foreground">
          Go to your dashboard
        </Link>
      </footer>
    </main>
  );
}
