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
    icon: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300",
    badge:
      "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    dot: "bg-emerald-500",
    bar: "bg-emerald-500",
  },
  warning: {
    icon: "bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300",
    badge:
      "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
    dot: "bg-amber-500",
    bar: "bg-amber-500",
  },
  danger: {
    icon: "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300",
    badge: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    dot: "bg-rose-500",
    bar: "bg-rose-500",
  },
  neutral: {
    icon: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
    badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
    dot: "bg-slate-400",
    bar: "bg-slate-400",
  },
};

interface StatCardProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  /** Position in a grid, used to stagger the entrance animation. */
  index?: number;
  /** Makes the whole card a link. Links inside `hint` need `relative z-10`. */
  href?: string;
  className?: string;
}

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
  return (
    <div
      style={{ "--i": index } as React.CSSProperties}
      className={cn(
        "animate-rise relative rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800",
        href &&
          "transition-colors focus-within:ring-2 focus-within:ring-indigo-500 hover:border-slate-300",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-slate-500">
          {href ? (
            <Link
              href={href}
              className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
            >
              {label}
            </Link>
          ) : (
            label
          )}
        </p>
        {Icon && (
          <Icon
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0",
              tone === "warning"
                ? "text-amber-500"
                : tone === "danger"
                  ? "text-rose-500"
                  : "text-slate-400",
            )}
          />
        )}
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
