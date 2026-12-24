import Form from "next/form";
import Link from "next/link";
import { FIELD_CLASS } from "@/components/ui/input";
import { LinkLabel, SubmitButton } from "@/components/ui/pending";
import type { DateRange } from "@/lib/work-hours";

interface DateRangeFilterProps extends DateRange {
  /** Page the filter reloads. */
  action: string;
  /** Other choices in the address to keep. */
  keep?: Record<string, string>;
  /** Names in `keep` that `children` already submits, so the form does not send them twice. */
  selectNames?: string[];
  /** Extra filters, inside the same form. */
  children?: React.ReactNode;
}

/** Dates in the page address, so a filtered view can be reloaded and shared. Works without scripts. */
export function DateRangeFilter({ action, from, to, keep = {}, selectNames = [], children }: DateRangeFilterProps) {
  const field = `${FIELD_CLASS} w-auto`;
  return (
    <Form action={action} prefetch={false} scroll={false} className="flex flex-wrap items-end gap-3 text-xs text-slate-500">
      {Object.entries(keep).filter(([name]) => !selectNames.includes(name)).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label className="space-y-1">
        <span className="block">From</span>
        <input key={from} type="date" name="from" defaultValue={from} required className={field} />
      </label>
      <label className="space-y-1">
        <span className="block">To</span>
        <input key={to} type="date" name="to" defaultValue={to} required className={field} />
      </label>
      {children}
      <SubmitButton variant="outline" pendingLabel="Applying...">
        Apply
      </SubmitButton>
      <span className="flex h-9 items-center gap-3">
        {[7, 30, 90].map((days) => (
          <Link
            key={days}
            href={`${action}?${new URLSearchParams({ ...keep, range: String(days) })}`}
            className="rounded underline-offset-2 hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <LinkLabel>{`${days} days`}</LinkLabel>
          </Link>
        ))}
      </span>
    </Form>
  );
}
