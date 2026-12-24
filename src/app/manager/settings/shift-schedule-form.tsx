"use client";

import { useState, useTransition } from "react";
import { Panel } from "@/components/ui/panel";
import { FIELD_CLASS, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { useFeedback } from "@/components/ui/feedback";
import { actionFailureMessage } from "@/lib/action-error";
import { useMounted } from "@/components/dashboard/use-mounted";
import { SettingRow } from "@/components/dashboard/setting-row";
import { describeDay, endsNextDay, WEEK, type ShiftSchedule } from "@/lib/shift-schedule";
import { saveShiftScheduleAction } from "./actions";

interface DayRow {
  weekday: number;
  works: boolean;
  start: string;
  end: string;
}

const toRows = (schedule: ShiftSchedule | null): DayRow[] =>
  WEEK.map(({ weekday }) => {
    const day = schedule?.days.find((d) => d.weekday === weekday);
    if (day) return { ...day, works: true };
    // First visit: Monday to Friday, as a starting point to edit. Nothing is saved yet.
    return { weekday, works: !schedule && weekday >= 1 && weekday <= 5, start: "09:00", end: "17:00" };
  });

export function ShiftScheduleForm({
  organizationId,
  initial,
  schedulerRunning,
}: {
  organizationId: string;
  initial: ShiftSchedule | null;
  /** False when the once-a-minute clock-out job has not reported lately. */
  schedulerRunning: boolean;
}) {
  const feedback = useFeedback();
  const mounted = useMounted();
  const [isPending, startTransition] = useTransition();
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [chosenZone, setChosenZone] = useState(initial?.timezone ?? "");
  const [rows, setRows] = useState(() => toRows(initial));
  const [error, setError] = useState<string | null>(null);

  // A team that never chose one is offered the manager's own time zone.
  const timezone =
    chosenZone || (mounted ? Intl.DateTimeFormat().resolvedOptions().timeZone : "") || "UTC";
  const zones = mounted ? [...new Set([timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])] : [timezone];

  const update = (weekday: number, patch: Partial<DayRow>) =>
    setRows((current) => current.map((row) => (row.weekday === weekday ? { ...row, ...patch } : row)));

  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    const days = rows
      .filter((row) => row.works)
      .map(({ weekday, start, end }) => ({ weekday, start, end }));
    if (enabled && days.length === 0) {
      setError("Choose at least one working day.");
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const res = await saveShiftScheduleAction(organizationId, { enabled, timezone, days });
        if (res.error) setError(res.error);
        else if (res.pending) feedback.success("Sent for approval. The current schedule stays until then.");
        else feedback.success("Shift schedule saved.");
      } catch (err) {
        setError(actionFailureMessage(err));
      }
    });
  };

  return (
    <Panel
      id="schedule"
      title="Shift schedule"
      flush
      action={
        <StatusBadge tone={initial?.enabled ? "success" : "neutral"} dot>
          {initial?.enabled ? "On" : "Off"}
        </StatusBadge>
      }
    >
      <form onSubmit={save}>
        <SettingRow
          title="End shifts automatically"
          hint="When a shift ends, members are clocked out and their time is saved. They get a notice 5 minutes before."
        >
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="size-4 accent-primary"
            />
            Use this schedule
          </label>
          {initial?.enabled && !schedulerRunning && (
            <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Automatic clock-out isn&apos;t running right now. Shifts still end at the right time, but only
              once the member opens TrackMe. Ask your admin to check it.
            </p>
          )}
          {initial?.enabled && (
            <ul aria-label="Saved schedule" className="mt-3 space-y-0.5 text-sm text-slate-600">
              {WEEK.map(({ weekday, label }) => {
                const day = initial.days.find((d) => d.weekday === weekday);
                return day ? <li key={weekday}>{`${label}: ${describeDay(day)}`}</li> : null;
              })}
            </ul>
          )}
        </SettingRow>

        <SettingRow title="Time zone" hint="Also used for daily hours and reports.">
          <select
            aria-label="Time zone"
            value={timezone}
            onChange={(e) => setChosenZone(e.target.value)}
            className={`${FIELD_CLASS} max-w-xs`}
          >
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </SettingRow>

        <SettingRow
          title="Working days"
          hint="Members can clock in from 2 hours before the start. On other days they need an extra shift, which you approve on their page. Longer or new hours, and turning the schedule off, need a second approval."
        >
          <ul className="space-y-2">
            {WEEK.map(({ weekday, label }) => {
              const row = rows.find((r) => r.weekday === weekday)!;
              return (
                <li key={weekday} className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
                  <label className="flex w-32 cursor-pointer items-center gap-2.5 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      checked={row.works}
                      onChange={(e) => update(weekday, { works: e.target.checked })}
                      className="size-4 accent-primary"
                    />
                    {label}
                  </label>
                  {row.works ? (
                    <span className="flex items-center gap-2 text-sm text-slate-500">
                      <Input
                        type="time"
                        required
                        aria-label={`${label} start`}
                        value={row.start}
                        onChange={(e) => update(weekday, { start: e.target.value })}
                        className="w-34"
                      />
                      to
                      <Input
                        type="time"
                        required
                        aria-label={`${label} end`}
                        value={row.end}
                        onChange={(e) => update(weekday, { end: e.target.value })}
                        className="w-34"
                      />
                      {row.start && row.end && endsNextDay(row) && <span className="text-xs">next day</span>}
                    </span>
                  ) : (
                    <span className="text-sm text-slate-500">Off</span>
                  )}
                </li>
              );
            })}
          </ul>
        </SettingRow>

        <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
          <Button type="submit" loading={isPending}>
            {isPending ? "Saving…" : "Save schedule"}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-rose-700">
              {error}
            </p>
          )}
        </div>
      </form>
    </Panel>
  );
}
