"use client";

import { useState, useEffect, useTransition, useOptimistic } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Clock, Coffee, Play, Square } from "lucide-react";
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
import { createClient } from "@/lib/supabase/client";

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

export function TimeTracker({
  organizationId,
  activeSession,
  projects,
}: TimeTrackerProps) {
  const router = useRouter();
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [currentSession, setOptimisticSession] = useOptimistic(
    activeSession,
    (_current, update: ActiveSession | null) => update,
  );

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel("public:work_sessions:employee")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "work_sessions",
          filter: `organization_id=eq.${organizationId}`,
        },
        () => router.refresh(),
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [organizationId, router]);

  useEffect(() => {
    if (!currentSession) {
      setTimeout(() => setElapsedSeconds(0), 0);
      return;
    }

    const startTime = new Date(currentSession.started_at).getTime();
    const update = () =>
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - startTime) / 1000)),
      );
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

  function handleClockIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const formData = new FormData(event.currentTarget);
    formData.append("organizationId", organizationId);
    const projectId = (formData.get("projectId") as string) || null;
    const notes = (formData.get("notes") as string) || null;
    const temporarySession: ActiveSession = {
      id: "temp-session",
      status: "active",
      started_at: new Date().toISOString(),
      project_id: projectId,
      notes,
      organization_id: organizationId,
    };

    setElapsedSeconds(0);
    startTransition(async () => {
      setOptimisticSession(temporarySession);
      const result = await clockIn(formData);
      if (result?.error) setError("Could not clock in. Please try again.");
    });
  }

  function handlePause() {
    if (!currentSession) return;
    setError(null);
    const previousSession = currentSession;
    startTransition(async () => {
      setOptimisticSession({ ...previousSession, status: "paused" });
      const result = await pauseSession(previousSession.id);
      if (result?.error)
        setError("Could not update your shift. Please try again.");
    });
  }

  function handleResume() {
    if (!currentSession) return;
    setError(null);
    const previousSession = currentSession;
    startTransition(async () => {
      setOptimisticSession({ ...previousSession, status: "active" });
      const result = await resumeSession(previousSession.id);
      if (result?.error)
        setError("Could not update your shift. Please try again.");
    });
  }

  function handleClockOut() {
    if (!currentSession) return;
    setError(null);
    setElapsedSeconds(0);
    const previousSession = currentSession;
    startTransition(async () => {
      setOptimisticSession(null);
      const result = await clockOut(previousSession.id);
      if (result?.error) setError("Could not clock out. Please try again.");
    });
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
    <Card className="animate-rise mx-auto w-full max-w-xl rounded-3xl border-slate-200/80 bg-white shadow-sm">
      <CardHeader className="px-6 pt-6 sm:px-8 sm:pt-8">
        <div className="flex items-center justify-between gap-4">
          <CardTitle className="text-xl font-semibold text-slate-900">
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
      <CardContent className="space-y-6 px-6 pb-6 sm:px-8 sm:pb-8">
        {error && (
          <div
            role="alert"
            className="animate-rise rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
          >
            {error}
          </div>
        )}

        <div
          className={`flex min-h-44 flex-col items-center justify-center rounded-2xl px-6 py-8 transition-colors duration-500 ${
            isWorking
              ? "bg-emerald-50/70 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:ring-emerald-500/20"
              : isOnBreak
                ? "bg-amber-50/70 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/20"
                : "bg-slate-50 ring-1 ring-slate-200/70 dark:ring-slate-800"
          }`}
        >
          <span className="mb-2 text-sm font-medium text-slate-500">
            {isOnBreak ? "Shift paused" : "Time on shift"}
          </span>
          <span
            role="timer"
            aria-live="off"
            className="font-mono text-5xl font-semibold tabular-nums tracking-tight text-slate-950 sm:text-6xl"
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
          <div className="space-y-3">
            {isWorking ? (
              <Button
                variant="outline"
                className="h-12 w-full rounded-xl border-slate-200 text-base font-semibold"
                onClick={handlePause}
                disabled={isPending}
              >
                <Coffee aria-hidden="true" />
                Take a Break
              </Button>
            ) : (
              <Button
                className="h-12 w-full rounded-xl text-base font-semibold"
                onClick={handleResume}
                disabled={isPending}
              >
                <Play aria-hidden="true" />
                Resume Work
              </Button>
            )}
            <Button
              variant="outline"
              className="h-11 w-full rounded-xl border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
              onClick={handleClockOut}
              disabled={isPending}
            >
              <Square aria-hidden="true" />
              {isPending ? "Clocking out..." : "Clock Out"}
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
                    className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700"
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
                    className="h-11 rounded-xl border-slate-200"
                  />
                </div>
              </div>
            </details>
            <Button
              type="submit"
              className="h-12 w-full rounded-xl text-base font-semibold"
              disabled={isPending}
            >
              <Play aria-hidden="true" />
              {isPending ? "Clocking in..." : "Clock In"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
