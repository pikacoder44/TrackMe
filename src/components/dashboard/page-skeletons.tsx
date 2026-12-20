import { Skeleton } from "@/components/ui/skeleton";

function CardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800">
      {children}
    </div>
  );
}

function HeaderSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-72 max-w-full" />
    </div>
  );
}

function StatRowSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <CardShell key={i}>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-4 h-8 w-20" />
          <Skeleton className="mt-3 h-3 w-32" />
        </CardShell>
      ))}
    </div>
  );
}

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:divide-slate-800 dark:border-slate-800">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-3 w-56 max-w-full" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** Loading state for list-style dashboards (admin, manager overview and members). */
export function ListPageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="mx-auto max-w-6xl space-y-8"
    >
      <HeaderSkeleton />
      <StatRowSkeleton />
      <ListSkeleton />
    </div>
  );
}

/** Loading state for chart pages. */
export function ChartPageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="mx-auto max-w-5xl space-y-8"
    >
      <HeaderSkeleton />
      <StatRowSkeleton />
      <div className="grid gap-6 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <CardShell key={i}>
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-6 h-64 w-full" />
          </CardShell>
        ))}
      </div>
    </div>
  );
}

/** Loading state for the member shift page. */
export function ShiftPageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="mx-auto w-full max-w-xl space-y-6"
    >
      <CardShell>
        <Skeleton className="h-6 w-28" />
        <Skeleton className="mt-6 h-44 w-full rounded-xl" />
        <Skeleton className="mt-6 h-12 w-full rounded-xl" />
      </CardShell>
      <ListSkeleton rows={2} />
    </div>
  );
}

/** Loading state for table pages such as work history. */
export function TablePageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="mx-auto max-w-5xl space-y-6"
    >
      <HeaderSkeleton />
      <StatRowSkeleton />
      <ListSkeleton rows={6} />
    </div>
  );
}
