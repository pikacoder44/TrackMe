"use client";

import { useMemo, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronRight,
  Clock,
  Coffee,
  Play,
  Square,
  TriangleAlert,
} from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [pending, setPending] = useState<AttendanceOperation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const keys = useRef(createActionKeys()).current;
  const [initial] = useState(() => seedFrom(activeSession));
  const { attendance, apply, refresh } = useAttendance(organizationId, initial);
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
  ) {
    if (pending) return;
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
        return;
      }
      if (operation === "clock_in" && result.outcome === "noop") {
        setNotice("You were already clocked in. Showing your current shift.");
      }
      router.refresh(); // history and activity are server rendered
    } catch {
      keys.settle(operation, "unknown", sessionId);
      setError("Connection problem. Check your shift below, then try again.");
      void refresh();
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
    void run("clock_out", id, (key) => clockOut(id, key), "Could not clock out. Please try again.");
  }

  const isWorking = currentSession?.status === "active";
  const isOnBreak = currentSession?.status === "paused";
  const stateLabel = isWorking
    ? "Working"
    : isOnBreak
      ? "On break"
      : "Ready to start";
  const projectName = currentSession?.project_id
    ? projects.find((project) => project.id === currentSession.project_id)
        ?.name
    : null;

  return (
    <Card className="animate-rise w-full gap-0 rounded-xl border-slate-200 bg-white py-0 shadow-none">
      <CardHeader className="border-b border-slate-100 px-5 py-4 sm:px-6 dark:border-slate-800">
        <div className="flex items-center justify-between gap-4">
          <CardTitle className="text-sm font-semibold text-slate-900">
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
            className="animate-rise flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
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
            className="animate-rise rounded-xl bg-slate-100 px-4 py-3 text-sm font-medium text-slate-700"
          >
            {notice}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="animate-rise rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
          >
            {error}
          </div>
        )}

        <div
          className={`flex min-h-48 flex-col items-center justify-center rounded-lg px-6 py-8 transition-colors duration-500 ${
            isWorking
              ? "bg-emerald-50/50 ring-1 ring-emerald-200/80 dark:bg-emerald-500/10 dark:ring-emerald-500/20"
              : isOnBreak
                ? "bg-amber-50/50 ring-1 ring-amber-200/80 dark:bg-amber-500/10 dark:ring-amber-500/20"
                : "bg-slate-50 ring-1 ring-slate-200/70 dark:ring-slate-800"
          }`}
        >
          <span className="mb-2 text-sm font-medium text-slate-500">
            {isOnBreak ? "Shift paused" : "Time on shift"}
          </span>
          <span
            role="timer"
            aria-live="off"
            className="font-mono text-5xl font-semibold tabular-nums tracking-tight text-slate-950 sm:text-6xl lg:text-7xl"
          >
            {formatTime(elapsedSeconds)}
          </span>
          {currentSession && (
            <span className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
              <Clock aria-hidden="true" className="size-3.5" />
              Started{" "}
              {new Date(currentSession.started_at).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })}
              {projectName ? ` · ${projectName}` : ""}
            </span>
          )}
        </div>

        {currentSession ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {isWorking ? (
              <Button
                variant="outline"
                className="h-11 w-full rounded-lg border-slate-200 text-sm font-semibold"
                onClick={handlePause}
                disabled={isPending}
              >
                <Coffee aria-hidden="true" />
                {pending === "break_start" ? PENDING_LABEL.break_start : "Take a Break"}
              </Button>
            ) : (
              <Button
                className="h-11 w-full rounded-lg text-sm font-semibold"
                onClick={handleResume}
                disabled={isPending}
              >
                <Play aria-hidden="true" />
                {pending === "break_end" ? PENDING_LABEL.break_end : "Resume Work"}
              </Button>
            )}
            <Button
              variant="outline"
              className="h-11 w-full rounded-lg border-rose-200 text-sm font-semibold text-rose-700 hover:bg-rose-50 hover:text-rose-800 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
              onClick={handleClockOut}
              disabled={isPending}
            >
              <Square aria-hidden="true" />
              {pending === "clock_out" ? PENDING_LABEL.clock_out : "Clock Out"}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleClockIn} className="space-y-4">
            <details className="group rounded-xl">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg py-2 text-sm font-medium text-slate-500 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 [&::-webkit-details-marker]:hidden">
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
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700"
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
                    className="h-10 rounded-lg border-slate-200 text-sm"
                  />
                </div>
              </div>
            </details>
            <Button
              type="submit"
              className="h-11 w-full rounded-lg text-sm font-semibold"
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
