import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export type Tone = "brand" | "success" | "warning" | "danger" | "neutral";

export const TONE_STYLES: Record<
  Tone,
  { icon: string; badge: string; dot: string; bar: string }
> = {
  brand: {
    icon: "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300",
    badge:
      "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
    dot: "bg-indigo-500",
    bar: "bg-indigo-500",
  },
  success: {
    icon: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    badge:
      "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    dot: "bg-emerald-500",
    bar: "bg-emerald-500",
  },
  warning: {
    icon: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
    badge:
      "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
    dot: "bg-amber-500",
    bar: "bg-amber-500",
  },
  danger: {
    icon: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    badge: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    dot: "bg-rose-500",
    bar: "bg-rose-500",
  },
  neutral: {
    icon: "bg-slate-100 text-slate-600 ",
    badge: "bg-slate-100 text-slate-600 ",
    dot: "bg-slate-400",
    bar: "bg-slate-400",
  },
};

interface StatCardProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  /** Shown only for tones that need attention (warning, danger). */
  icon?: LucideIcon;
  tone?: Tone;
  /** Position in a grid, used to stagger the entrance animation. */
  index?: number;
  /** Makes the whole card a link. Links inside `hint` need `relative z-10`. */
  href?: string;
  className?: string;
}

/** A number with its label. No decoration: the figure is the content. */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "brand",
  index = 0,
  href,
  className,
}: StatCardProps) {
  const attention = tone === "warning" || tone === "danger";
  return (
    <div
      style={{ "--i": index } as React.CSSProperties}
      className={cn(
        "animate-rise relative rounded-lg border border-slate-200 bg-card px-4 py-3.5",
        href &&
          "transition-colors focus-within:ring-2 focus-within:ring-ring hover:border-slate-300",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {href ? (
            <Link
              href={href}
              className="after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none"
            >
              {label}
            </Link>
          ) : (
            label
          )}
        </p>
        {Icon && attention && (
          <Icon
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0",
              tone === "warning" ? "text-amber-700" : "text-rose-700",
            )}
          />
        )}
      </div>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/** Joins related StatCards into one bordered strip separated by hairlines. */
export function StatStrip({
  children,
  label,
  className,
}: {
  children: React.ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "grid gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 *:rounded-none *:border-0",
        className,
      )}
    >
      {children}
    </section>
  );
}
