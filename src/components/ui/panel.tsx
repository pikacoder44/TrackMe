import { cn } from "@/lib/utils";

interface PanelProps {
  title?: string;
  description?: string;
  /** Right side of the header: a link, button or count. */
  action?: React.ReactNode;
  /** Remove body padding for tables and lists that run edge to edge. */
  flush?: boolean;
  id?: string;
  index?: number;
  className?: string;
  children: React.ReactNode;
}

/** The one container for dashboard sections: a titled, hairline-bordered surface. */
export function Panel({
  title,
  description,
  action,
  flush,
  id,
  index = 0,
  className,
  children,
}: PanelProps) {
  return (
    <section
      id={id}
      aria-label={title}
      style={{ "--i": index } as React.CSSProperties}
      className={cn(
        "animate-rise scroll-mt-20 rounded-lg border border-slate-200 bg-card",
        className,
      )}
    >
      {(title || action) && (
        <div className="flex min-h-12 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            {title && (
              <h2 className="truncate text-sm font-medium text-slate-900">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 text-xs text-slate-500">{description}</p>
            )}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
      )}
      <div className={flush ? undefined : "p-4 sm:p-5"}>{children}</div>
    </section>
  );
}
