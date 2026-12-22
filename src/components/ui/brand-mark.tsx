import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * The TrackMe symbol: a time ring with a pointer. The open top-left gap is the
 * tracked moment; the pointer sits in it. Same artwork in `src/app/icon.svg`.
 * Colours are fixed (brand blue), so it reads equally well on light and dark.
 */
export function BrandMark({ className = "size-8" }: { className?: string }) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("shrink-0 drop-shadow-[0_1px_1.5px_rgb(15_23_42/0.28)]", className)}
    >
      <defs>
        <linearGradient id={`${id}-fill`} x1="16" y1="0" x2="16" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6F98FF" />
          <stop offset="1" stopColor="#3057E0" />
        </linearGradient>
        <linearGradient id={`${id}-gloss`} x1="16" y1="0" x2="16" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0.34" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id}-fill)`} />
      <path d="M0 9a9 9 0 0 1 9-9h14a9 9 0 0 1 9 9v5C24 17 8 17 0 14z" fill={`url(#${id}-gloss)`} />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="#fff" strokeOpacity="0.22" />
      <g fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
        <circle cx="16" cy="16" r="9.5" strokeOpacity="0.3" />
        <path d="M16 6.5A9.5 9.5 0 1 1 6.5 16" />
        <path d="M16 16 9.3 9.3" />
      </g>
      <circle cx="9.3" cy="9.3" r="2.3" fill="#fff" />
      <circle cx="16" cy="16" r="1.9" fill="#fff" />
    </svg>
  );
}

/** Symbol plus wordmark. Use `BrandMark` alone where space is tight (collapsed sidebar). */
export function BrandLogo({
  className,
  markClassName,
}: {
  className?: string;
  markClassName?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <BrandMark className={markClassName} />
      <span className="text-[1.0625rem] leading-none tracking-[-0.03em] text-slate-900">
        <span className="font-semibold">Track</span>
        <span className="font-normal">Me</span>
      </span>
    </span>
  );
}
