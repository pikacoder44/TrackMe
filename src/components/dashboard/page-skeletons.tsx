import { Skeleton } from "@/components/ui/skeleton";

function CardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-card p-5  ">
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
    <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-card ">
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
      aria-busy="true"
      aria-label="Loading"
      className="max-w-6xl space-y-8"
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
      aria-busy="true"
      aria-label="Loading"
      className="max-w-6xl space-y-8"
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
      aria-busy="true"
      aria-label="Loading"
      className="mx-auto w-full max-w-xl space-y-6"
    >
      <CardShell>
        <Skeleton className="h-6 w-28" />
        <Skeleton className="mt-6 h-44 w-full rounded-lg" />
        <Skeleton className="mt-6 h-12 w-full rounded-lg" />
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
      aria-busy="true"
      aria-label="Loading"
      className="max-w-6xl space-y-6"
    >
      <HeaderSkeleton />
      <StatRowSkeleton />
      <ListSkeleton rows={6} />
    </div>
  );
}

/** Loading state for settings and detail pages: a stack of titled panels with rows. */
export function SettingsPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className="max-w-4xl space-y-6"
    >
      <HeaderSkeleton />
      {[3, 2].map((rows, panel) => (
        <div
          key={panel}
          className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-card"
        >
          <div className="px-5 py-4">
            <Skeleton className="h-5 w-36" />
          </div>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex items-center justify-between gap-6 px-5 py-4">
              <div className="space-y-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-52 max-w-full" />
              </div>
              <Skeleton className="h-9 w-40 max-w-[45%] rounded-lg" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function PanelSkeleton({ rows, title = "w-32" }: { rows: number; title?: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-card">
      <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
        <Skeleton className={`h-5 ${title}`} />
      </div>
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <Skeleton className="size-8 shrink-0 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-36 max-w-full" />
              <Skeleton className="h-3 w-48 max-w-full" />
            </div>
            <Skeleton className="h-5 w-14 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Manager overview: heading, team roster with filter bar, and side panels. */
export function ManagerDashboardSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-4 w-32" />
      </div>
      <div className="grid items-start gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-card">
            <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex gap-2">
                {[16, 20, 16].map((w, i) => (
                  <Skeleton key={i} className="h-8 rounded-lg" style={{ width: `${w * 4}px` }} />
                ))}
              </div>
              <Skeleton className="h-9 w-full rounded-lg sm:max-w-56" />
            </div>
            <div className="divide-y divide-slate-100">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <Skeleton className="size-8 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-4 w-36 max-w-full" />
                    <Skeleton className="h-3 w-28 max-w-full" />
                  </div>
                  <Skeleton className="hidden h-5 w-20 rounded-full md:block" />
                  <Skeleton className="h-4 w-12" />
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="grid min-w-0 items-start gap-6 md:grid-cols-2 2xl:grid-cols-1">
          <PanelSkeleton rows={3} />
          <PanelSkeleton rows={2} />
        </div>
      </div>
    </div>
  );
}

/** Admin overview: workspace health strip, teams table, and side panels. */
export function AdminDashboardSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="space-y-6">
      <div className="grid divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-card lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)_minmax(0,15rem)] lg:divide-x lg:divide-y-0">
        <div className="space-y-4 p-6">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-10 w-16" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
        <div className="space-y-3 p-6">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
        </div>
        <div className="space-y-4 p-6">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-3 w-36" />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-card">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 sm:px-5">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-8 w-28 rounded-lg" />
          </div>
          <div className="divide-y divide-slate-100">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
                <Skeleton className="size-3 shrink-0 rounded-full" />
                <Skeleton className="h-4 w-32" />
                <Skeleton className="ml-auto hidden h-4 w-24 sm:block" />
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
            ))}
          </div>
        </div>
        <div className="grid min-w-0 items-start gap-6 md:grid-cols-2 xl:grid-cols-1">
          <PanelSkeleton rows={2} />
          <PanelSkeleton rows={2} />
        </div>
      </div>
    </div>
  );
}

/** "Your attendance" on the manager overview, while the team above is already shown. */
export function MyShiftSkeleton() {
  return (
    <section id="my-shift" aria-label="Your attendance" className="scroll-mt-20">
      <div role="status" aria-busy="true" aria-label="Loading" className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <CardShell>
          <Skeleton className="h-6 w-28" />
          <Skeleton className="mx-auto mt-6 size-60 rounded-full" />
          <Skeleton className="mt-6 h-11 w-full rounded-lg" />
        </CardShell>
        <PanelSkeleton rows={2} />
      </div>
    </section>
  );
}

/** The part of a report below its tabs and dates. */
export function ReportTabSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="space-y-6">
      <CardShell>
        <Skeleton className="h-12 w-48" />
        <Skeleton className="mt-3 h-4 w-80 max-w-full" />
      </CardShell>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <CardShell>
          <Skeleton className="h-5 w-24" />
          <Skeleton className="mt-6 h-72 w-full" />
        </CardShell>
        <PanelSkeleton rows={3} />
      </div>
    </div>
  );
}
