import type { CSSProperties, ReactNode } from "react";
import { BarChart3, ClipboardCheck, Timer, UserCheck, Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

/**
 * Hero illustration: a floating dashboard fragment ringed by feature cards.
 * Every number here is example data. Pure CSS motion (transform only, so it
 * costs nothing in JS and stops under prefers-reduced-motion).
 */

const glass =
  "rounded-2xl border border-border bg-card/90 shadow-[inset_0_1px_0_var(--edge-soft),0_16px_32px_-20px_var(--shadow-ink)]";

/**
 * Mobile: a normal card with a gentle bob. Desktop (lg): `ph` (0-1) is its place on the
 * shared orbit. The outer box moves up and down (depth: scale, opacity, stacking), the
 * inner box moves sideways; together they trace an ellipse (see `.orbit-*` in globals.css).
 */
function FloatCard({
  title,
  icon,
  ph,
  delay,
  duration = 7,
  className,
  children,
}: {
  title: string;
  icon: ReactNode;
  ph: number;
  delay: number;
  duration?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("orbit-y", className)} style={{ "--ph": ph } as CSSProperties}>
      <div className="orbit-x">
        <div className="orbit-card">
          <div
            className={cn(glass, "animate-float p-4 lg:animate-none")}
            style={{ "--float-delay": `-${delay}s`, "--float-d": `${duration}s` } as CSSProperties}
          >
            <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
              <span className="grid size-7 place-items-center rounded-lg bg-brand-soft text-accent-foreground">{icon}</span>
              {title}
            </p>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ dot, label, value }: { dot?: string; label: string; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 text-sm">
      <span className="flex items-center gap-2 text-slate-600">
        {dot && <span className={cn("size-2 rounded-full", dot)} />}
        {label}
      </span>
      <span className="font-medium tabular-nums text-slate-900">{value}</span>
    </li>
  );
}

const people = [
  { name: "Maya Rivera", ring: "ring-success" },
  { name: "Jonah Weiss", ring: "ring-success" },
  { name: "Priya Nair", ring: "ring-warning" },
  { name: "Leo Santos", ring: "ring-slate-300" },
  { name: "Ana Costa", ring: "ring-success" },
];
const week = [46, 62, 55, 78, 70, 38, 24];
const days = ["M", "T", "W", "T", "F", "S", "S"];
const RING = 2 * Math.PI * 54;
const steps = ["Clock In", "Start break", "Resume work", "Clock Out"];

function Dashboard() {
  return (
    <div className="animate-fade lg:absolute lg:left-1/2 lg:top-1/2 lg:z-20 lg:w-[28rem] lg:-translate-x-1/2 lg:-translate-y-1/2 xl:w-[31rem]">
      <div className="lg:[transform:perspective(1400px)_rotateX(7deg)]">
        <div className={cn(glass, "animate-float bg-card p-5")} style={{ "--float-d": "9s", "--float-y": "-4px" } as CSSProperties}>
          <div className="flex items-center justify-between">
            <span className="flex gap-1.5" aria-hidden="true">
              <i className="size-2.5 rounded-full bg-slate-300" />
              <i className="size-2.5 rounded-full bg-slate-300" />
              <i className="size-2.5 rounded-full bg-slate-300" />
            </span>
            <span className="text-xs text-slate-500">Example data</span>
          </div>

          <div className="mt-5 grid grid-cols-[auto_1fr] items-center gap-6">
            <div className="relative size-32 sm:size-36">
              <svg viewBox="0 0 120 120" className="size-full -rotate-90">
                <circle cx="60" cy="60" r="54" fill="none" strokeWidth="6" className="stroke-slate-200" />
                <circle
                  cx="60" cy="60" r="54" fill="none" strokeWidth="6" strokeLinecap="round"
                  strokeDasharray={RING} strokeDashoffset={RING * 0.32} className="stroke-primary"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xs text-slate-500">Time on shift</span>
                <span className="font-mono text-xl tabular-nums text-slate-950 sm:text-2xl">04:58:12</span>
                <span className="mt-1 flex items-center gap-1.5 text-xs text-success">
                  <span className="relative size-1.5 rounded-full bg-success live-dot" />
                  Working
                </span>
              </div>
            </div>

            <div>
              <p className="text-xs text-slate-500">Hours this week</p>
              <div className="mt-2 flex h-20 items-end gap-1.5">
                {week.map((h, i) => (
                  <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                    <span
                      className={cn("w-full flex-none rounded-t-md", i === 3 ? "bg-primary" : "bg-primary/30")}
                      style={{ height: `${h}%` }}
                    />
                    <span className="text-[10px] text-slate-500">{days[i]}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-border pt-4">
            <ul className="flex gap-3">
              {people.map((p) => (
                <li key={p.name} className={cn("rounded-full ring-2 ring-offset-2 ring-offset-card", p.ring)}>
                  <Avatar name={p.name} size="sm" />
                </li>
              ))}
            </ul>
            <span className="text-xs text-slate-500">3 working now</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function HeroStage() {
  return (
    <div aria-hidden="true" className="relative mx-auto mt-14 max-w-5xl select-none lg:mt-16 lg:h-[38rem] lg:[--ax:22rem] lg:[--ay:13.5rem] xl:[--ax:24rem]">
      <Dashboard />

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:contents">
        <FloatCard
          title="Live attendance" ph={0.05} icon={<UserCheck className="size-4" />} delay={0} duration={7}
        >
          <ul className="mt-3 space-y-2">
            <Row dot="bg-success" label="Working" value="12" />
            <Row dot="bg-warning" label="On break" value="3" />
            <Row dot="bg-slate-300" label="Not started" value="5" />
          </ul>
        </FloatCard>

        <FloatCard
          title="Team activity" ph={0.25} icon={<Users className="size-4" />} delay={2} duration={8}
        >
          <ul className="mt-3 space-y-2">
            <Row label="Team members" value="24" />
            <Row label="Work sessions" value="38" />
          </ul>
          <div className="mt-3 flex h-8 items-end gap-1">
            {[30, 55, 40, 80, 60, 90, 70, 50].map((h, i) => (
              <span key={i} className="flex-1 rounded-sm bg-success/60" style={{ height: `${h}%` }} />
            ))}
          </div>
        </FloatCard>

        <FloatCard
          title="Work approvals" ph={0.45} icon={<ClipboardCheck className="size-4" />} delay={1} duration={8}
        >
          <ul className="mt-3 space-y-2">
            <Row label="Submitted" value="126 h" />
            <Row dot="bg-warning" label="Waiting" value="8" />
            <Row dot="bg-success" label="Approved" value="41" />
          </ul>
          <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-slate-200">
            <span className="w-4/5 bg-success" />
            <span className="w-[12%] bg-warning" />
          </div>
        </FloatCard>

        <FloatCard
          title="Analytics" ph={0.65} icon={<BarChart3 className="size-4" />} delay={3} duration={7.5}
        >
          <p className="mt-3 text-2xl font-semibold tabular-nums text-slate-950">
            1,284 <span className="text-sm font-normal text-slate-500">hours tracked</span>
          </p>
          <svg viewBox="0 0 200 48" className="mt-2 h-12 w-full" preserveAspectRatio="none">
            <path d="M0 40 C25 36 35 20 60 24 S100 38 125 18 S170 8 200 6 V48 H0Z" className="fill-primary/20" />
            <path d="M0 40 C25 36 35 20 60 24 S100 38 125 18 S170 8 200 6" fill="none" strokeWidth="2" strokeLinecap="round" className="stroke-primary" />
          </svg>
          <p className="mt-1 text-xs text-slate-500">Attendance trends · Team reports</p>
        </FloatCard>

        <FloatCard
          title="Time tracking" ph={0.85} icon={<Timer className="size-4" />} delay={4} duration={9} className="sm:col-span-2 lg:col-span-1"
        >
          <ol className="mt-3 grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-2">
            {steps.map((s, i) => (
              <li
                key={s}
                className={cn(
                  "rounded-lg border px-1 py-2",
                  i === 0 ? "border-transparent bg-primary text-primary-foreground" : "border-border text-slate-600",
                )}
              >
                {s}
              </li>
            ))}
          </ol>
        </FloatCard>
      </div>
    </div>
  );
}
