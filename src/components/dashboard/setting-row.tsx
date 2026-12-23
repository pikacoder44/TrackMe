/** One setting: what it is on the left, its control on the right. */
export function SettingRow({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-3 border-b border-slate-200 px-4 py-4 last:border-b-0 sm:px-5 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-8">
      <div>
        <p className="text-sm font-medium text-slate-900">{title}</p>
        {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
