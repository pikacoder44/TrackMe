import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** A drawing that replaces the icon when the empty state is a main moment. */
  illustration?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  illustration,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "animate-fade flex flex-col items-center justify-center px-6 py-10 text-center",
        className,
      )}
    >
      {illustration ?? (
        <Icon aria-hidden="true" className="mb-3 size-6 text-slate-400" strokeWidth={1.5} />
      )}
      <p className="text-sm font-medium text-slate-900">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-sm text-slate-500">{description}</p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
