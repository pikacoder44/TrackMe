"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { TimeTracker } from "@/components/dashboard/time-tracker";
import { AppUsageTable } from "@/components/dashboard/app-usage-table";
import { createClient } from "@/lib/supabase/client";
import { aggregateEventsToAppUsage } from "@/lib/telemetry";
import {
  mergeFeedEvents,
  toFeedEvent,
  type FeedEvent,
} from "@/lib/activity-feed";

export type ActivityEventItem = FeedEvent;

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

interface EmployeeDashboardClientProps {
  userId: string;
  organizationId: string;
  activeSession: ActiveSession | null;
  projects: Project[];
  initialEvents?: ActivityEventItem[];
  children?: ReactNode;
}

const FEED_COLUMNS =
  "id, session_id, event_type, window_title, app_name, recorded_at";

export function EmployeeDashboardClient({
  userId,
  organizationId,
  activeSession,
  projects,
  initialEvents = [],
  children,
}: EmployeeDashboardClientProps) {
  const sessionId = activeSession?.id ?? null;
  // Events delivered live, tagged with the session they belong to so a new
  // shift never shows the previous shift's activity.
  const [live, setLive] = useState<{
    sessionId: string | null;
    items: ActivityEventItem[];
  }>({ sessionId: null, items: [] });
  const [connection, setConnection] = useState<"live" | "reconnecting">("live");

  useEffect(() => {
    if (!sessionId) return;

    const supabase = createClient();
    let cancelled = false;

    const addEvents = (incoming: ActivityEventItem[]) => {
      if (cancelled || incoming.length === 0) return;
      setLive((current) => {
        const base = current.sessionId === sessionId ? current.items : [];
        const merged = mergeFeedEvents(base, incoming, { sessionId });
        return merged === base && current.sessionId === sessionId
          ? current
          : { sessionId, items: merged };
      });
    };

    // Catch up on anything missed before the subscription was ready or while
    // the connection was down. Ids make the merge safe against duplicates.
    const catchUp = async () => {
      const { data, error } = await supabase
        .from("activity_events")
        .select(FEED_COLUMNS)
        .eq("user_id", userId)
        .eq("session_id", sessionId)
        .order("recorded_at", { ascending: false })
        .limit(100);
      if (!error) addEvents((data ?? []) as ActivityEventItem[]);
    };

    const channel = supabase
      .channel(`member:activity:${userId}:${sessionId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "activity_events",
          filter: `user_id=eq.${userId}`,
        },
        (change) => {
          const row = change.new as Record<string, unknown>;
          if (row.organization_id !== organizationId) return;
          const event = toFeedEvent(row);
          if (event) addEvents([event]);
        },
      )
      .subscribe((status) => {
        if (cancelled) return;
        if (status === "SUBSCRIBED") {
          setConnection("live");
          void catchUp();
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnection("reconnecting");
        }
      });

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [userId, organizationId, sessionId]);

  const feed = useMemo(
    () =>
      mergeFeedEvents(
        initialEvents,
        live.sessionId === sessionId ? live.items : [],
        { sessionId },
      ),
    [initialEvents, live, sessionId],
  );

  const { entries, activeSeconds, idleSeconds } =
    aggregateEventsToAppUsage(feed);
  const totalTracked = activeSeconds + idleSeconds;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My shift"
        description={new Intl.DateTimeFormat(undefined, {
          weekday: "long",
          month: "long",
          day: "numeric",
        }).format(new Date())}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <TimeTracker
            organizationId={organizationId}
            activeSession={activeSession}
            projects={projects}
          />
          <details
            style={{ "--i": 3 } as React.CSSProperties}
            className="animate-rise w-full rounded-xl border border-slate-200 bg-white px-4 dark:border-slate-800"
          >
            <summary className="cursor-pointer rounded-lg py-3 text-sm font-medium text-slate-600 marker:text-slate-400 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400">
              App activity details
            </summary>
            <div className="mt-3">
              {sessionId && connection === "reconnecting" && (
                <p role="status" className="mb-2 text-xs text-slate-500">
                  Reconnecting. Activity will catch up shortly.
                </p>
              )}
              <AppUsageTable
                entries={entries}
                totalTrackedSeconds={totalTracked}
                activeSeconds={activeSeconds}
                idleSeconds={idleSeconds}
              />
            </div>
          </details>
        </div>
        <div className="min-w-0 space-y-6">
          {children}
          <Panel flush title="Quick links">
            <ul className="divide-y divide-slate-100 p-1.5 text-sm dark:divide-slate-800">
              <li>
                <Link
                  href="/member/history"
                  className="flex items-center justify-between rounded-lg px-2 py-2 font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  Work history{" "}
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 text-slate-400"
                  />
                </Link>
              </li>
              <li>
                <Link
                  href="/extension"
                  className="flex items-center justify-between rounded-lg px-2 py-2 font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  Browser extension{" "}
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 text-slate-400"
                  />
                </Link>
              </li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
