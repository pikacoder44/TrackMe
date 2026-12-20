import { cn } from "@/lib/utils";
import { TONE_STYLES, type Tone } from "@/components/ui/stat-card";

interface StatusBadgeProps {
  tone?: Tone;
  /** Shows a small dot; `live` also pulses it. */
  dot?: boolean;
  live?: boolean;
  children: React.ReactNode;
  className?: string;
}

export function StatusBadge({
  tone = "neutral",
  dot = false,
  live = false,
  children,
  className,
}: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium",
        TONE_STYLES[tone].badge,
        className,
      )}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn(
            "relative size-1.5 rounded-full",
            TONE_STYLES[tone].dot,
            live && "live-dot text-current",
          )}
        />
      )}
      {children}
    </span>
  );
}
