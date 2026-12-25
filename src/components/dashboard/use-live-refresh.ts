"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export const LIVE_REFRESH_DEBOUNCE_MS = 1000;
export const LIVE_REFRESH_FALLBACK_MS = 30_000;
/**
 * Every member reports about every 30 s, so a team of ten would otherwise reload
 * the page every few seconds. Shift changes are not held back by this.
 */
export const LIVE_ACTIVITY_GAP_MS = 10_000;

/**
 * Re-fetches the server-rendered page when the workspace's activity or shifts
 * change. Realtime only delivers rows the signed-in manager may read (RLS).
 * Bursts collapse into one refresh, and a slow poll covers a dropped or
 * unavailable Realtime connection so the page never stays stale. A hidden tab
 * waits and catches up when it is looked at again.
 */
export function useLiveRefresh(organizationId: string, channelKey: string) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    const opened = Date.now();
    let last = 0;
    let missed = false;
    let due = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setTimeout>;

    const visible = () => document.visibilityState === "visible";
    const startPoll = () => {
      clearTimeout(poll);
      poll = setTimeout(() => (visible() ? refresh() : startPoll()), LIVE_REFRESH_FALLBACK_MS);
    };
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      missed = false;
      last = Date.now();
      startPoll();
      router.refresh();
    };
    const refreshSoon = (gap: number) => {
      if (!visible()) {
        missed = true;
        return;
      }
      const at = Math.max(Date.now() + LIVE_REFRESH_DEBOUNCE_MS, last + gap);
      if (timer && due <= at) return;
      if (timer) clearTimeout(timer);
      due = at;
      timer = setTimeout(refresh, at - Date.now());
    };

    const filter = `organization_id=eq.${organizationId}`;
    const activityChannel = supabase
      .channel(`${channelKey}:activity_events`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "activity_events", filter },
        () => refreshSoon(LIVE_ACTIVITY_GAP_MS),
      )
      .subscribe();
    const sessionChannel = supabase
      .channel(`${channelKey}:work_sessions`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "work_sessions", filter },
        () => refreshSoon(0),
      )
      .subscribe();

    const onWake = () => {
      if (visible() && (missed || Date.now() - Math.max(last, opened) >= LIVE_REFRESH_FALLBACK_MS)) refresh();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", refresh);
    startPoll();

    return () => {
      if (timer) clearTimeout(timer);
      clearTimeout(poll);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", refresh);
      supabase.removeChannel(activityChannel);
      supabase.removeChannel(sessionChannel);
    };
  }, [organizationId, channelKey, router]);
}
