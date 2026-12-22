import Link from "next/link";

/** Brand panel shown beside the sign-in and registration forms on wide screens. */
export function AuthAside({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <aside className="rail relative hidden flex-col justify-between p-10 lg:flex">
      <Link href="/" aria-label="TrackMe home" className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900">
        <span className="inline-flex size-8 items-center justify-center rounded-lg bg-indigo-500 text-white">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="8" />
            <path d="M12 7.5V12l3 2" />
          </svg>
        </span>
        TrackMe
      </Link>
      <div>
        <svg viewBox="0 0 120 120" aria-hidden="true" className="mb-8 size-40" fill="none" strokeLinecap="round">
          <circle cx="60" cy="60" r="54" strokeWidth="2" className="stroke-slate-200" />
          {Array.from({ length: 12 }, (_, i) => (
            <line key={i} x1="60" y1="12" x2="60" y2={i % 3 === 0 ? 20 : 16} strokeWidth={i % 3 === 0 ? 3 : 2} className={i % 3 === 0 ? "stroke-slate-400" : "stroke-slate-200"} transform={`rotate(${i * 30} 60 60)`} />
          ))}
          <path d="M60 60V32" strokeWidth="4" className="stroke-slate-950" />
          <path d="M60 60L82 72" strokeWidth="4" className="stroke-indigo-400" />
        </svg>
        <h2 className="max-w-sm text-4xl font-semibold leading-tight tracking-tight text-slate-950">{title}</h2>
        {children && <div className="mt-4 max-w-sm text-base leading-7 text-slate-600">{children}</div>}
      </div>
      <p className="text-sm text-slate-500">Shifts, breaks and team hours in one place.</p>
    </aside>
  );
}

/** Brand panel on the left, the page's own card centred on the right. */
export function AuthSplit({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <AuthAside title={title}>{aside}</AuthAside>
      <div className="flex flex-col items-center justify-center bg-slate-50 p-4">{children}</div>
    </div>
  );
}
