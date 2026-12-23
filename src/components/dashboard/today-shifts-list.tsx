import Link from "next/link";
import { Clock } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { ClockIllustration } from "@/components/ui/clock-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { formatHoursMinutes } from "@/lib/work-hours";
import { StatusBadge } from "@/components/ui/status-badge";

interface TodayShift {
  id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  /** Recorded working time, breaks taken off. Empty while the shift is open or when it was declined. */
  worked_seconds?: number | null;
}

interface TodayShiftsListProps {
  shifts: TodayShift[];
  /** Today's total as counted by the server, the running shift included. */
  totalSeconds?: number;
  historyHref?: string;
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

export function TodayShiftsList({ shifts, totalSeconds, historyHref = "/member/history" }: TodayShiftsListProps) {
  const workedSeconds = shifts.reduce((total, shift) => total + (shift.worked_seconds ?? 0), 0);
  const summary = totalSeconds !== undefined
    ? `${formatHoursMinutes(totalSeconds)} today`
    : workedSeconds > 0 ? `${formatHoursMinutes(workedSeconds)} done` : null;

  return (
    <Panel
      flush
      index={2}
      title="Today's shifts"
      description={`${summary ? `${summary}, ` : ""}${shifts.length} ${shifts.length === 1 ? "shift" : "shifts"}`}
      action={
        <Link
          href={historyHref}
          className="text-xs font-medium text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Work history
        </Link>
      }
    >
      <div>
        {shifts.length > 0 ? (
          <ul className="divide-y divide-slate-200">
            {shifts.map((shift) => {
              const isActive = shift.status === "active";
              const isPaused = shift.status === "paused";
              const statusLabel = isActive
                ? "In progress"
                : isPaused
                  ? "On break"
                  : "Complete";

              return (
                <li
                  key={shift.id}
                  className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <p className="tabular-nums text-sm font-medium text-slate-900">
                      {formatTime(shift.started_at)}
                      <span className="px-2 text-slate-400">–</span>
                      {shift.ended_at ? formatTime(shift.ended_at) : "Now"}
                    </p>
                    {shift.worked_seconds != null && (
                      <p className="mt-1 text-xs tabular-nums text-slate-500">
                        {formatHoursMinutes(shift.worked_seconds)} worked
                      </p>
                    )}
                  </div>
                  <StatusBadge
                    tone={isActive ? "success" : isPaused ? "warning" : "neutral"}
                    dot
                    live={isActive}
                  >
                    {statusLabel}
                  </StatusBadge>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            icon={Clock}
            illustration={<ClockIllustration className="-mb-2 h-44 w-56 border-0" />}
            title="No shifts yet today"
            description="Clock in to start your first shift."
            className="py-6"
          />
        )}
      </div>
    </Panel>
  );
}
