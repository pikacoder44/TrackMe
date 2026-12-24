"use client";

import { useState, useTransition } from "react";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { useFeedback } from "@/components/ui/feedback";
import { actionFailureMessage } from "@/lib/action-error";
import { describeDay, WEEK, type ShiftSchedule } from "@/lib/shift-schedule";
import type { ScheduleRequest } from "@/lib/schedule-requests";
import type { ScheduleDecision } from "@/lib/attendance";
import { decideScheduleRequestAction } from "./schedule-request-actions";

const DONE: Record<ScheduleDecision, string> = {
  approved: "New schedule is in use.",
  rejected: "Request rejected.",
  cancelled: "Request withdrawn.",
};

function Schedule({ title, schedule }: { title: string; schedule: ShiftSchedule }) {
  return (
    <div>
      <p className="text-sm font-medium text-slate-900">{title}</p>
      {schedule.enabled ? (
        <ul aria-label={title} className="mt-1 space-y-0.5 text-sm text-slate-600">
          <li>{schedule.timezone.replaceAll("_", " ")}</li>
          {WEEK.map(({ weekday, label }) => {
            const day = schedule.days.find((d) => d.weekday === weekday);
            return <li key={weekday}>{`${label}: ${day ? describeDay(day) : "Off"}`}</li>;
          })}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-slate-600">No schedule. Anyone can clock in at any time.</p>
      )}
    </div>
  );
}

export function ScheduleRequests({
  requests,
  userId,
  teamNames,
}: {
  requests: ScheduleRequest[];
  userId: string;
  /** Shown when the list covers several teams. */
  teamNames?: Record<string, string>;
}) {
  const feedback = useFeedback();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  /** The request and answer being sent, for the spinner on that button. */
  const [sending, setSending] = useState<string | null>(null);

  if (requests.length === 0) return null;

  const decide = (id: string, decision: ScheduleDecision) => {
    if (isPending) return;
    setError(null);
    setSending(id + decision);
    startTransition(async () => {
      try {
        const res = await decideScheduleRequestAction(id, decision);
        if (res.error) setError(res.error);
        else feedback.success(DONE[decision]);
      } catch (err) {
        setError(actionFailureMessage(err));
      }
    });
  };
  const button = (id: string, decision: ScheduleDecision) => ({
    disabled: isPending,
    loading: isPending && sending === id + decision,
    onClick: () => decide(id, decision),
  });

  return (
    <Panel id="schedule-requests" title="Schedule changes to approve">
      <ul className="space-y-6">
        {requests.map((request) => {
          const mine = request.requestedBy === userId;
          const team = teamNames?.[request.organizationId];
          return (
            <li key={request.id} className="space-y-3">
              <p className="text-sm text-slate-700">
                {mine
                  ? "You asked for this change. Another manager or your admin has to approve it."
                  : `${request.requesterName} asked for this change${team ? ` for ${team}` : ""}.`}{" "}
                The current schedule stays until then.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Schedule title="Now" schedule={request.current} />
                <Schedule title="Proposed" schedule={request.proposed} />
              </div>
              <div className="flex flex-wrap gap-2">
                {mine ? (
                  <Button variant="outline" {...button(request.id, "cancelled")}>
                    Withdraw request
                  </Button>
                ) : (
                  <>
                    <Button {...button(request.id, "approved")}>
                      Approve change
                    </Button>
                    <Button variant="outline" {...button(request.id, "rejected")}>
                      Reject
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-3 text-sm text-rose-700">
          {error}
        </p>
      )}
    </Panel>
  );
}
