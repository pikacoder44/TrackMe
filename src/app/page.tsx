import Link from "next/link";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { createClient } from "@/lib/supabase/server";

function AnimatedTeamScene() {
  return (
    <div
      aria-hidden="true"
      className="relative flex min-h-[340px] select-none items-center justify-center md:min-h-[390px]"
    >
      {/* Tilted decorative backdrop shapes */}
      <div className="trackme-float-slow absolute right-6 top-6 h-52 w-52 rotate-6 rounded-[2rem] border-2 border-slate-950 bg-sky-300 dark:border-slate-500 dark:bg-sky-900/70" />
      <div className="trackme-float-reverse absolute bottom-6 left-4 h-36 w-36 -rotate-6 rounded-[1.75rem] border-2 border-slate-950 bg-amber-300 dark:border-slate-500 dark:bg-amber-900/50" />

      {/* Bouncing Cartoon Stopwatch Mascot */}
      <div className="trackme-bob absolute -top-2 left-4 z-30 sm:left-8">
        <svg
          viewBox="0 0 120 125"
          className="h-28 w-28 sm:h-32 sm:w-32"
          fill="none"
        >
          <rect
            x="48"
            y="6"
            width="24"
            height="12"
            rx="4"
            fill="#fb923c"
            stroke="#0f172a"
            strokeWidth="4"
          />
          <circle
            cx="60"
            cy="68"
            r="46"
            fill="#fde047"
            stroke="#0f172a"
            strokeWidth="5"
          />
          <circle
            cx="60"
            cy="68"
            r="34"
            fill="#fffdf5"
            stroke="#0f172a"
            strokeWidth="3.5"
          />
          {/* Animated sweeping clock hand */}
          <line
            x1="60"
            y1="68"
            x2="60"
            y2="42"
            stroke="#f43f5e"
            strokeWidth="4.5"
            strokeLinecap="round"
            className="trackme-spin-hand"
          />
          <line
            x1="60"
            y1="68"
            x2="77"
            y2="76"
            stroke="#0f172a"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <circle cx="60" cy="68" r="5" fill="#0f172a" />
          {/* Cartoon eyes & smile */}
          <circle cx="47" cy="76" r="3" fill="#0f172a" />
          <circle cx="73" cy="76" r="3" fill="#0f172a" />
          <path
            d="M51 84c3 4 15 4 18 0"
            stroke="#0f172a"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Abstract Animated Time-Block Illustration (Zero names or data) */}
      <div className="relative z-20 mt-14 w-full max-w-[330px] rotate-[1.5deg] rounded-3xl border-2 border-slate-950 bg-card p-6 shadow-[7px_7px_0px_#0f172a] dark:border-slate-500 dark:shadow-[7px_7px_0px_#334155]">
        {/* Window dots */}
        <div className="mb-5 flex items-center gap-2">
          <span className="size-3 rounded-full border-2 border-slate-950 bg-rose-400" />
          <span className="size-3 rounded-full border-2 border-slate-950 bg-amber-300" />
          <span className="size-3 rounded-full border-2 border-slate-950 bg-emerald-400" />
        </div>

        {/* Animated abstract progress bars */}
        <div className="space-y-4">
          <div className="trackme-card-1 flex items-center gap-3 rounded-2xl border-2 border-slate-950 bg-emerald-200/80 p-3 dark:border-slate-600 dark:bg-emerald-950/60">
            <span className="size-3.5 shrink-0 animate-pulse rounded-full border-2 border-slate-950 bg-emerald-400" />
            <div className="h-3 flex-1 rounded-full bg-emerald-500/40 dark:bg-emerald-400/30" />
            <span className="h-3 w-10 rounded-full bg-slate-950/20 dark:bg-white/20" />
          </div>

          <div className="trackme-card-2 flex items-center gap-3 rounded-2xl border-2 border-slate-950 bg-sky-200/80 p-3 dark:border-slate-600 dark:bg-sky-950/60">
            <span className="size-3.5 shrink-0 animate-pulse rounded-full border-2 border-slate-950 bg-sky-400" />
            <div className="h-3 w-2/3 rounded-full bg-sky-500/40 dark:bg-sky-400/30" />
            <span className="ml-auto h-3 w-10 rounded-full bg-slate-950/20 dark:bg-white/20" />
          </div>

          <div className="trackme-card-3 flex items-center gap-3 rounded-2xl border-2 border-slate-950 bg-amber-200/80 p-3 dark:border-slate-600 dark:bg-amber-950/50">
            <span className="size-3.5 shrink-0 rounded-full border-2 border-slate-950 bg-amber-400" />
            <div className="h-3 w-4/5 rounded-full bg-amber-500/40 dark:bg-amber-400/30" />
            <span className="ml-auto h-3 w-10 rounded-full bg-slate-950/20 dark:bg-white/20" />
          </div>
        </div>
      </div>

      <span
        aria-hidden="true"
        className="absolute bottom-4 right-4 rotate-6 text-4xl font-black text-rose-400"
      >
        ✳
      </span>
    </div>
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

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="min-h-screen overflow-hidden bg-background text-foreground">
      <style>{`
        @keyframes trackme-bob { 0%, 100% { transform: translateY(0) rotate(-3deg); } 50% { transform: translateY(-9px) rotate(3deg); } }
        @keyframes trackme-spin-hand { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes trackme-float-slow { 0%, 100% { transform: translateY(0) rotate(6deg); } 50% { transform: translateY(-8px) rotate(8deg); } }
        @keyframes trackme-float-reverse { 0%, 100% { transform: translateY(0) rotate(-6deg); } 50% { transform: translateY(8px) rotate(-8deg); } }
        @keyframes trackme-slide-in { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(4px); } }
        .trackme-bob { animation: trackme-bob 2.8s ease-in-out infinite; }
        .trackme-spin-hand { transform-origin: 60px 68px; animation: trackme-spin-hand 8s linear infinite; }
        .trackme-float-slow { animation: trackme-float-slow 4s ease-in-out infinite; }
        .trackme-float-reverse { animation: trackme-float-reverse 3.6s ease-in-out infinite; }
        .trackme-card-1 { animation: trackme-slide-in 3.2s ease-in-out infinite; }
        .trackme-card-2 { animation: trackme-slide-in 3.2s ease-in-out 0.4s infinite; }
        .trackme-card-3 { animation: trackme-slide-in 3.2s ease-in-out 0.8s infinite; }
        @media (prefers-reduced-motion: reduce) {
          .trackme-bob, .trackme-spin-hand, .trackme-float-slow, .trackme-float-reverse, .trackme-card-1, .trackme-card-2, .trackme-card-3 {
            animation: none !important;
          }
        }
      `}</style>

      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Link
          href="/"
          aria-label="TrackMe home"
          className="flex items-center gap-2 text-xl font-black"
        >
          <span
            style={{ color: "#090d16" }}
            className="flex size-9 items-center justify-center rounded-xl border-2 border-slate-950 bg-yellow-300 shadow-[2px_2px_0px_#0f172a] dark:border-slate-500 dark:shadow-[2px_2px_0px_#334155]"
          >
            T
          </span>
          TrackMe
        </Link>
        <nav className="flex items-center gap-3">
          <Link
            href="/extension"
            className="rounded-lg px-3 py-2 text-sm font-bold hover:bg-muted"
          >
            Extension
          </Link>
          {user && (
            <Link
              href="/dashboard"
              className="rounded-lg px-3 py-2 text-sm font-bold hover:bg-muted"
            >
              Dashboard
            </Link>
          )}
          <ThemeToggle />
        </nav>
      </header>

      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-9 sm:px-8 md:grid-cols-[1.05fr_.95fr] md:gap-6 md:pb-24 md:pt-14">
        <div className="relative z-10">
          <span
            style={{ color: "#090d16" }}
            className="mb-5 inline-flex -rotate-2 items-center rounded-lg border-2 border-slate-950 bg-yellow-300 px-3.5 py-1.5 text-sm font-extrabold shadow-[3px_3px_0px_#0f172a] dark:border-slate-500 dark:shadow-[3px_3px_0px_#334155]"
          >
            A calmer way to track work
          </span>

          <h1 className="max-w-xl text-4xl font-black leading-[1.08] tracking-tight text-foreground sm:text-6xl">
            Simple time tracking for teams.
          </h1>

          <p className="mt-4 max-w-lg text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
            Clock in with one tap, see who is working right now, and review work
            hours without the clutter.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              href="/register"
              style={{ color: "#090d16" }}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-slate-950 bg-emerald-400 px-6 text-base font-extrabold shadow-[4px_4px_0px_#0f172a] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-emerald-300 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none dark:border-slate-600 dark:shadow-[4px_4px_0px_#334155]"
            >
              Get Started
            </Link>

            <Link
              href="/login"
              className="inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-slate-950 bg-card px-6 text-base font-extrabold text-foreground shadow-[4px_4px_0px_#0f172a] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-accent active:translate-x-[2px] active:translate-y-[2px] active:shadow-none dark:border-slate-600 dark:shadow-[4px_4px_0px_#334155]"
            >
              Sign In
            </Link>
          </div>
        </div>

        <AnimatedTeamScene />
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
        {user && (
          <Link
            href="/dashboard"
            className="font-semibold hover:text-foreground"
          >
            Go to your dashboard
          </Link>
        )}
      </footer>
    </main>
  );
}
