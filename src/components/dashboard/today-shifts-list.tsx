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
  return (
    <section className="mx-auto w-full max-w-xl space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          Today&apos;s shifts
        </h2>
        <span className="text-sm text-slate-500">{shifts.length}</span>
      </div>
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
        {shifts.length > 0 ? (
          <ul className="divide-y divide-slate-100">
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
                  className="flex items-center justify-between gap-4 px-5 py-4 sm:px-6"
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
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
                      isActive
                        ? "bg-emerald-50 text-emerald-700"
                        : isPaused
                          ? "bg-amber-50 text-amber-700"
                          : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {statusLabel}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-6 py-6 text-sm text-slate-500">
            No shifts yet today.
          </p>
        )}
      </div>
    </section>
  );
}
