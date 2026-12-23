"use client";

import { FIELD_CLASS } from "@/components/ui/input";
import { useMemo, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronRight,
  Coffee,
  Play,
  Square,
  TriangleAlert,
} from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useFeedback } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import {
  clockIn,
  pauseSession,
  resumeSession,
  clockOut,
} from "@/app/dashboard/actions";
import { createActionKeys, outcomeOf } from "@/lib/attendance/action-keys";
import type { AttendanceOperation, AttendanceState } from "@/lib/attendance/types";
import { useAttendance } from "./use-attendance";
import { useShiftNotices } from "./use-shift-notices";
import { useMounted } from "./use-mounted";

interface Project {
  id: string;
  name: string;
}

interface ActiveSession {
  id: string;
  status: "active" | "paused" | "completed";
  started_at: string;
  project_id: string | null;
  notes: string | null;
  organization_id: string;
}

interface TimeTrackerProps {
  organizationId: string;
  activeSession: ActiveSession | null;
  projects: Project[];
}

type ActionResult = {
  error?: string;
  code?: string;
  outcome?: string;
  attendance?: AttendanceState;
};

/** First paint from the server-rendered shift. Revision -1 means "not confirmed yet". */
function seedFrom(session: ActiveSession | null): AttendanceState {
  return {
    state: !session ? "clocked_out" : session.status === "paused" ? "on_break" : "clocked_in",
    session: session
      ? {
          sessionId: session.id,
          organizationId: session.organization_id,
          status: session.status === "paused" ? "paused" : "active",
          startedAt: session.started_at,
          breakSeconds: 0,
          stale: false,
        }
      : null,
    revision: -1,
    asOf: new Date(0).toISOString(),
  };
}

const PENDING_LABEL: Record<AttendanceOperation, string> = {
  clock_in: "Clocking in...",
  clock_out: "Clocking out...",
  break_start: "Starting break...",
  break_end: "Resuming...",
};

export function TimeTracker({
  organizationId,
  activeSession,
  projects,
}: TimeTrackerProps) {
  const router = useRouter();
  const feedback = useFeedback();
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [pending, setPending] = useState<AttendanceOperation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const keys = useRef(createActionKeys()).current;
  const mounted = useMounted();
  const [initial] = useState(() => seedFrom(activeSession));
  const { attendance, apply, refresh } = useAttendance(organizationId, initial);
  useShiftNotices(attendance, refresh);
  const isPending = pending !== null;

  const serverSession = attendance.session;
  const currentSession = useMemo(
    () =>
      serverSession
        ? {
            id: serverSession.sessionId,
            status: serverSession.status,
            started_at: serverSession.startedAt,
            project_id:
              activeSession?.id === serverSession.sessionId
                ? activeSession.project_id
                : null,
          }
        : null,
    [serverSession, activeSession],
  );
  const isStale = serverSession?.stale === true;

  useEffect(() => {
    if (!currentSession) {
      const t = setTimeout(() => setElapsedSeconds(0), 0);
      return () => clearTimeout(t);
    }
    const startTime = new Date(currentSession.started_at).getTime();
    const update = () =>
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startTime) / 1000)));
    const timer = setTimeout(update, 0);
    if (currentSession.status === "active") {
      const interval = setInterval(update, 1000);
      return () => {
        clearTimeout(timer);
        clearInterval(interval);
      };
    }
    return () => clearTimeout(timer);
  }, [currentSession]);

  function formatTime(seconds: number) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    return [hours, minutes, remainder]
      .map((value) => String(value).padStart(2, "0"))
      .join(":");
  }

  /**
   * Run one attendance action. Nothing changes on screen until the server
   * confirms it. A retry of an action whose outcome is unknown reuses its key.
   */
  async function run(
    operation: AttendanceOperation,
    sessionId: string | null,
    call: (key: string) => Promise<ActionResult>,
    failure: string,
  ): Promise<boolean> {
    if (pending) return false;
    setError(null);
    setNotice(null);
    setPending(operation);
    const key = keys.keyFor(operation, sessionId);
    try {
      const result = await call(key);
      keys.settle(operation, outcomeOf(result), sessionId);
      apply(result.attendance);
      if (result.error) {
        setError(result.code === "internal" ? failure : result.error);
        void refresh();
        return false;
      }
      if (operation === "clock_in" && result.outcome === "noop") {
        setNotice("You were already clocked in. Showing your current shift.");
      }
      router.refresh(); // history and activity are server rendered
      return true;
    } catch {
      keys.settle(operation, "unknown", sessionId);
      setError("Connection problem. Check your shift below, then try again.");
      void refresh();
      return false;
    } finally {
      setPending(null);
    }
  }

  function handleClockIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(
      "clock_in",
      null,
      (key) => {
        form.set("idempotencyKey", key);
        return clockIn(form);
      },
      "Could not clock in. Please try again.",
    );
  }

  function handlePause() {
    if (!currentSession) return;
    const id = currentSession.id;
    void run("break_start", id, (key) => pauseSession(id, key), "Could not start your break. Please try again.");
  }

  function handleResume() {
    if (!currentSession) return;
    const id = currentSession.id;
    void run("break_end", id, (key) => resumeSession(id, key), "Could not resume. Please try again.");
  }

  function handleClockOut() {
    if (!currentSession) return;
    const id = currentSession.id;
    feedback.confirm({
      title: "Clock out and end this shift?",
      description:
        "Your current work session will be completed and your time saved. You can clock in again any time.",
      confirmLabel: "Clock Out",
      cancelLabel: "Keep working",
      successMessage: "You are clocked out. Your time is saved.",
      onConfirm: async () => {
        // Failures are shown by the tracker itself, next to the shift.
        const ok = await run("clock_out", id, (key) => clockOut(id, key), "Could not clock out. Please try again.");
        if (!ok) return { error: "failed", silent: true };
      },
    });
  }

  const isWorking = currentSession?.status === "active";
  const isOnBreak = currentSession?.status === "paused";
  const stateLabel = isWorking
    ? "Working"
    : isOnBreak
      ? "On break"
      : "Off Shift";
  const projectName = currentSession?.project_id
    ? projects.find((project) => project.id === currentSession.project_id)
        ?.name
    : null;

  return (
    <Card className="lift animate-rise w-full gap-0 rounded-lg border-slate-200 py-0 shadow-none">
      <CardHeader className="border-b border-slate-200 px-5 py-3.5 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <CardTitle className="text-sm font-medium text-slate-900">
            Your shift
          </CardTitle>
          <StatusBadge
            tone={isWorking ? "success" : isOnBreak ? "warning" : "neutral"}
            dot
            live={isWorking}
          >
            {stateLabel}
          </StatusBadge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 p-5 sm:p-6">
        {isStale && (
          <div
            role="alert"
            className="animate-rise flex items-start gap-2 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              You&apos;ve been clocked in for a very long time. If you forgot to
              clock out, clock out now. Nothing changes automatically.
            </span>
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="animate-rise rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700"
          >
            {notice}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="animate-rise rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            {error}
          </div>
        )}

        <div className="flex flex-col items-center justify-center px-6 py-2">
          <div className="relative size-60 sm:size-64">
            {/* Decorative: one lap of the ring is one hour of the shift. It is not a target. */}
            <svg viewBox="0 0 120 120" aria-hidden="true" className="size-full -rotate-90">
              <circle cx="60" cy="60" r="54" fill="none" strokeWidth="5" className="stroke-slate-200" />
              <circle
                cx="60"
                cy="60"
                r="54"
                fill="none"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 54}
                strokeDashoffset={2 * Math.PI * 54 * (1 - (currentSession ? (elapsedSeconds % 3600) / 3600 : 0))}
                className={`transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none ${
                  isWorking ? "stroke-emerald-400" : isOnBreak ? "stroke-amber-400" : "stroke-slate-400"
                }`}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="mb-1 text-sm text-slate-500">
                {isOnBreak ? "Shift paused" : currentSession ? "Time on shift" : "Ready"}
              </span>
              <span
                role="timer"
                aria-live="off"
                className={`font-mono text-3xl font-medium tabular-nums tracking-tight sm:text-4xl ${
                  isWorking ? "text-slate-950" : isOnBreak ? "text-amber-700" : "text-slate-600"
                }`}
              >
                {formatTime(elapsedSeconds)}
              </span>
              {currentSession && (
                <span className="mt-2 text-xs text-slate-500">
                  Started{" "}
                  {mounted
                    ? new Date(currentSession.started_at).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })
                    : ""}
                  {projectName ? `, ${projectName}` : ""}
                </span>
              )}
              {serverSession?.endsAt && mounted && (
                <span className="mt-0.5 text-xs text-slate-500">
                  Shift ends{" "}
                  {new Date(serverSession.endsAt).toLocaleString([], {
                    // A shift on a day off can end on a later day.
                    ...(new Date(serverSession.endsAt).toDateString() !== new Date().toDateString() && {
                      weekday: "short",
                    }),
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              )}
            </div>
          </div>
        </div>

        {currentSession ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {isWorking ? (
              <Button
                variant="outline"
                className="h-11 w-full"
                onClick={handlePause}
                loading={pending === "break_start"}
                disabled={isPending}
              >
                <Coffee aria-hidden="true" />
                {pending === "break_start" ? PENDING_LABEL.break_start : "Take a Break"}
              </Button>
            ) : (
              <Button
                className="h-11 w-full text-[0.9375rem]"
                onClick={handleResume}
                loading={pending === "break_end"}
                disabled={isPending}
              >
                <Play aria-hidden="true" />
                {pending === "break_end" ? PENDING_LABEL.break_end : "Resume work"}
              </Button>
            )}
            <Button
              variant="outline"
              className="h-11 w-full border-rose-200 bg-card text-rose-700 hover:bg-rose-50 hover:text-rose-800"
              onClick={handleClockOut}
              loading={pending === "clock_out"}
              disabled={isPending}
            >
              <Square aria-hidden="true" />
              {pending === "clock_out" ? PENDING_LABEL.clock_out : "Clock Out"}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleClockIn} className="space-y-4">
            <details className="group rounded-lg">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg py-2 text-sm font-medium text-slate-500 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 transition-transform duration-200 group-open:rotate-90"
                />
                Add project or note
              </summary>
              <div className="animate-fade grid grid-cols-1 gap-4 pt-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="projectId"
                    className="text-sm font-medium text-slate-700"
                  >
                    Project
                  </label>
                  <select
                    id="projectId"
                    name="projectId"
                    className={FIELD_CLASS}
                  >
                    <option value="">No project</option>
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="notes"
                    className="text-sm font-medium text-slate-700"
                  >
                    Note
                  </label>
                  <Input
                    id="notes"
                    name="notes"
                    placeholder="What are you working on?"
                    className="text-sm"
                  />
                </div>
              </div>
            </details>
            <Button
              type="submit"
              className="h-11 w-full text-[0.9375rem]"
              loading={pending === "clock_in"}
              disabled={isPending}
            >
              <Play aria-hidden="true" />
              {pending === "clock_in" ? PENDING_LABEL.clock_in : "Clock In"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
