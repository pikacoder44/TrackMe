import Link from "next/link";
import { Clock } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { ClockIllustration } from "@/components/ui/clock-illustration";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";

interface TodayShift {
  id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
}

interface TodayShiftsListProps {
  shifts: TodayShift[];
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatDuration(startedAt: string, endedAt: string) {
  const totalMinutes = Math.max(
    0,
    Math.floor(
      (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 60_000,
    ),
  );
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export function TodayShiftsList({ shifts }: TodayShiftsListProps) {
  const completedMinutes = shifts.reduce(
    (total, shift) =>
      shift.ended_at
        ? total +
          Math.max(
            0,
            Math.floor(
              (new Date(shift.ended_at).getTime() -
                new Date(shift.started_at).getTime()) /
                60_000,
            ),
          )
        : total,
    0,
  );
  const summary =
    completedMinutes > 0
      ? `${Math.floor(completedMinutes / 60)}h ${completedMinutes % 60}m done`
      : null;

  return (
    <Panel
      flush
      index={2}
      title="Today's shifts"
      description={`${summary ? `${summary}, ` : ""}${shifts.length} ${shifts.length === 1 ? "shift" : "shifts"}`}
      action={
        <Link
          href="/member/history"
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
                    {shift.ended_at && (
                      <p className="mt-1 text-xs tabular-nums text-slate-500">
                        {formatDuration(shift.started_at, shift.ended_at)}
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
            description="Clock in above to start your first shift."
            className="py-6"
          />
        )}
      </div>
    </Panel>
  );
}
