import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_STYLES, type Tone } from "@/components/ui/stat-card";

const SIZES = {
  sm: { box: "size-7 rounded-md", icon: "size-3.5" },
  md: { box: "size-9 rounded-lg", icon: "size-4" },
  lg: { box: "size-11 rounded-xl", icon: "size-5" },
} as const;

/** A Lucide icon in a softly tinted tile. One treatment wherever an icon needs emphasis. */
export function IconTile({
  icon: Icon,
  tone = "brand",
  size = "md",
  className,
}: {
  icon: LucideIcon;
  tone?: Tone;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "lift inline-flex shrink-0 items-center justify-center ring-1 ring-inset ring-current/10",
        SIZES[size].box,
        TONE_STYLES[tone].icon,
        className,
      )}
    >
      <Icon className={SIZES[size].icon} />
    </span>
  );
}
