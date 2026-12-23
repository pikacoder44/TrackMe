"use client";

import Link from "next/link";
import { History } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DateRangeFilter } from "@/components/dashboard/date-range-filter";
import { ReasonDialog } from "@/components/dashboard/reason-dialog";
import { useFeedback } from "@/components/ui/feedback";
import type { MemberRecords as Records, WorkRecord } from "@/lib/work-records";
import {
  countsTowardHours, describeEntry, formatHoursMinutes, toZonedInput, zonedToIso, type DateRange,
} from "@/lib/work-hours";
import {
  adjustEntryAction, approveExtraShiftAction, cancelExtensionAction, closeShiftAction, extendShiftAction, voidEntryAction,
} from "../actions";

interface MemberRecordsProps extends Records {
  organizationId: string;
  userId: string;
  range: DateRange;
  timeZone: string;
  /** Extra time only means something while a schedule ends shifts. */
  scheduleOn: boolean;
  /** Server time of this page, for the default values of time fields. */
  asOf: string;
  /** The manager is looking at their own records: nothing can be approved here. */
  own: boolean;
  selfApproval: React.ReactNode;
}

const labelClass = "block space-y-1.5 text-sm font-medium text-slate-700";

function TimeField({ label, name, value, max }: { label: string; name: string; value: string; max?: string }) {
  return (
    <label className={labelClass}>
      {label}
      <Input type="datetime-local" name={name} defaultValue={value} max={max} required />
    </label>
  );
}

export function MemberRecords({
  organizationId, userId, range, timeZone, scheduleOn, asOf, own, selfApproval, records, history, extension, extraShifts, failed,
}: MemberRecordsProps) {
  const feedback = useFeedback();
  const zoneLabel = timeZone.replaceAll("_", " ");
  const format = (options: Intl.DateTimeFormatOptions) => {
    const f = new Intl.DateTimeFormat("en-US", { timeZone, ...options });
    return (iso: string) => f.format(new Date(iso));
  };
  const day = format({ weekday: "short", month: "short", day: "numeric" });
  const time = format({ hour: "numeric", minute: "2-digit" });
  const dayTime = format({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const nowField = toZonedInput(new Date(asOf), timeZone);
  const soonField = toZonedInput(new Date(Date.parse(asOf) + 60 * 60 * 1000), timeZone);

  const eightHoursField = toZonedInput(new Date(Date.parse(asOf) + 8 * 60 * 60 * 1000), timeZone);

  const isOpen = (r: WorkRecord) => r.session_id !== null && r.time_entry_id === null && r.session_status !== "completed";
  const openShift = records.find(isOpen);
  const counted = records
    .filter((r) => isOpen(r) || countsTowardHours(r))
    .reduce((total, r) => total + r.worked_seconds, 0);

  const cancelExtension = () =>
    feedback.confirm({
      title: "Cancel the extra time?",
      description: "The shift ends at its normal time again. If that has passed, it ends now.",
      confirmLabel: "Cancel extra time",
      cancelLabel: "Keep it",
      tone: "danger",
      successMessage: "Extra time cancelled.",
      onConfirm: () => cancelExtensionAction(organizationId, extension!.id),
    });

  const cancelExtraShift = (shift: Records["extraShifts"][number]) =>
    feedback.confirm({
      title: "Cancel the extra shift?",
      description: "The member can't clock in for it any more. If they are working it now, they are clocked out and their time is saved.",
      confirmLabel: "Cancel shift",
      cancelLabel: "Keep it",
      tone: "danger",
      successMessage: "Extra shift cancelled.",
      onConfirm: () => cancelExtensionAction(organizationId, shift.id),
    });

  const actions = (r: WorkRecord) => {
    const when = day(r.started_at);
    // Nobody changes their own records; the database refuses it too.
    if (own) return null;
    if (isOpen(r)) {
      return (
        <ReasonDialog
          trigger="End shift"
          title="End this shift?"
          description="Use this when someone forgot to clock out. Time after the end you choose is not counted."
          confirmLabel="End shift"
          successMessage="Shift ended."
          onConfirm={async (reason, form) => {
            const endedAt = zonedToIso(String(form.get("endedAt")), timeZone);
            if (!endedAt) return { error: "Choose a valid time." };
            return closeShiftAction(organizationId, r.session_id!, endedAt, reason);
          }}
        >
          <TimeField label={`Ended at (${zoneLabel})`} name="endedAt" value={nowField} max={nowField} />
        </ReasonDialog>
      );
    }
    if (!r.time_entry_id || r.approval_status === "rejected") return null;
    const entryId = r.time_entry_id;
    return (
      <>
        <ReasonDialog
          trigger="Correct"
          triggerLabel={`Correct hours for ${when}`}
          title="Correct the hours"
          description={`Recorded: ${formatHoursMinutes(r.worked_seconds)}. The original stays in the history below.`}
          confirmLabel="Save correction"
          successMessage="Hours corrected."
          onConfirm={async (reason, form) =>
            adjustEntryAction(
              organizationId, entryId,
              Number(form.get("hours")) * 3600 + Number(form.get("minutes")) * 60, reason,
            )
          }
        >
          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>
              Hours
              <Input type="number" name="hours" min={0} max={47} step={1} required defaultValue={Math.floor(r.worked_seconds / 3600)} />
            </label>
            <label className={labelClass}>
              Minutes
              <Input type="number" name="minutes" min={0} max={59} step={1} required defaultValue={Math.floor((r.worked_seconds % 3600) / 60)} />
            </label>
          </div>
        </ReasonDialog>
        <ReasonDialog
          danger
          trigger="Don't count"
          triggerLabel={`Don't count ${when}`}
          title="Take this out of the hours?"
          description="The entry stays in the records but no longer counts. The member can see that."
          confirmLabel="Don't count it"
          successMessage="The entry no longer counts."
          onConfirm={(reason) => voidEntryAction(organizationId, entryId, reason)}
        />
      </>
    );
  };

  return (
    <div id="records" className="scroll-mt-20 space-y-6">
      <Panel
        title="Work records"
        description={`${formatHoursMinutes(counted)} counted. Times in ${zoneLabel}.`}
        flush
        action={
          scheduleOn && !own && (
            <div className="flex flex-wrap justify-end gap-2">
              <ReasonDialog
                trigger="Approve extra shift"
                title="Approve an extra shift?"
                description="For work on a day off. The member can clock in from 2 hours before the start, and is clocked out at the end."
                confirmLabel="Approve shift"
                successMessage="Extra shift approved."
                onConfirm={async (reason, form) => {
                  const startsAt = zonedToIso(String(form.get("startsAt")), timeZone);
                  const endsAt = zonedToIso(String(form.get("endsAt")), timeZone);
                  if (!startsAt || !endsAt) return { error: "Choose a valid time." };
                  if (endsAt <= startsAt) return { error: "The end must be after the start." };
                  if (Date.parse(endsAt) - Date.parse(startsAt) > 24 * 60 * 60 * 1000) return { error: "A shift can last 24 hours at most." };
                  return approveExtraShiftAction(organizationId, userId, startsAt, endsAt, reason);
                }}
              >
                <TimeField label={`Start (${zoneLabel})`} name="startsAt" value={nowField} />
                <TimeField label={`End (${zoneLabel})`} name="endsAt" value={eightHoursField} />
              </ReasonDialog>
              {openShift && !extension && (
                <ReasonDialog
                  trigger="Add extra time"
                  title="Let this shift run longer?"
                  description="It then ends by itself at the time you choose, at most 24 hours from now."
                  confirmLabel="Add extra time"
                  successMessage="Extra time added."
                  onConfirm={async (reason, form) => {
                    const endsAt = zonedToIso(String(form.get("endsAt")), timeZone);
                    if (!endsAt) return { error: "Choose a valid time." };
                    return extendShiftAction(organizationId, userId, endsAt, reason);
                  }}
                >
                  <TimeField label={`New end (${zoneLabel})`} name="endsAt" value={soonField} />
                </ReasonDialog>
              )}
            </div>
          )
        }
      >
        <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
          <DateRangeFilter action={`/manager/members/${userId}`} {...range} />
        </div>
        {own && (
          <div className="space-y-2 border-b border-slate-100 px-4 py-3 sm:px-5">
            <p className="text-sm text-slate-700">
              These are your own records. Only another manager of this team can end, correct or stop counting them.{" "}
              <Link href="/manager#my-shift" className="font-medium text-slate-900 underline">
                Clock in or out
              </Link>
            </p>
            {scheduleOn && selfApproval}
          </div>
        )}
        {extension && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3 text-sm text-slate-700 sm:px-5">
            <span>{`Extra time until ${dayTime(extension.endsAt)}. ${extension.reason}`}</span>
            {!own && (
              <Button size="sm" variant="outline" onClick={cancelExtension}>
                Cancel extra time
              </Button>
            )}
          </div>
        )}
        {extraShifts.map((shift) => (
          <div key={shift.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3 text-sm text-slate-700 sm:px-5">
            <span>{`Extra shift ${dayTime(shift.startsAt)} – ${dayTime(shift.endsAt)}. ${shift.reason}`}</span>
            {!own && (
              <Button size="sm" variant="outline" onClick={() => cancelExtraShift(shift)}>
                Cancel extra shift
              </Button>
            )}
          </div>
        ))}
        {records.length === 0 ? (
          <EmptyState
            icon={History}
            title={failed ? "Work records could not be loaded" : "No work in these dates"}
            description={failed ? "Refresh the page to try again." : "Choose other dates to see more."}
            className="py-8"
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {records.map((r) => {
              const status = isOpen(r)
                ? { label: r.session_status === "paused" ? "On break" : "In progress", tone: "success" as const }
                : describeEntry(r);
              const notes = [
                r.entry_type === "manual" ? "Added by hand" : null,
                r.break_seconds > 0 ? `${formatHoursMinutes(r.break_seconds)} break` : null,
                r.end_reason === "schedule" ? "Ended on schedule" : r.end_reason === "manager" ? "Ended by a manager" : null,
                r.description,
              ].filter(Boolean);
              return (
                <li
                  key={r.time_entry_id ?? r.session_id}
                  className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-5"
                >
                  <div className="w-44">
                    <p className="text-sm font-medium text-slate-900">{day(r.started_at)}</p>
                    <p className="text-xs tabular-nums text-slate-500">
                      {`${time(r.started_at)} – ${r.ended_at ? time(r.ended_at) : "Now"}`}
                    </p>
                  </div>
                  <p className={`w-20 text-sm font-medium tabular-nums ${r.approval_status === "rejected" ? "text-slate-500 line-through" : "text-slate-900"}`}>
                    {formatHoursMinutes(r.worked_seconds)}
                  </p>
                  <div className="min-w-0 flex-1 basis-40">
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                    {notes.length > 0 && <p className="mt-1 break-words text-xs text-slate-500">{notes.join(", ")}</p>}
                  </div>
                  <div className="flex items-center gap-2">{actions(r)}</div>
                </li>
              );
            })}
          </ul>
        )}
        {records.length >= 500 && (
          <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:px-5">
            Only the newest 500 records are shown. Choose fewer days to see the rest.
          </p>
        )}
        {!own && records.some((r) => r.entry_type === "manual" && r.approval_status === "pending") && (
          <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:px-5">
            Approve manual time on the{" "}
            <Link href="/manager/members#time-requests" className="font-medium text-slate-900 underline">
              Team page
            </Link>
            .
          </p>
        )}
      </Panel>

      <Panel title="Changes" description="Who changed what, and why. This history can't be edited." flush>
        {history.length === 0 ? (
          <p className="px-4 py-4 text-sm text-slate-500 sm:px-5">No changes in these dates.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {history.map((item) => (
              <li key={item.id} className="px-4 py-3 text-sm sm:px-5">
                <p className="text-slate-900">{item.what}</p>
                <p className="mt-0.5 break-words text-xs text-slate-500">
                  {`${item.who}, ${dayTime(item.at)}${item.reason ? `. Reason: ${item.reason}` : ""}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
