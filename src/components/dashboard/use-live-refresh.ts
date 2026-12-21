"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export const LIVE_REFRESH_DEBOUNCE_MS = 1000;
export const LIVE_REFRESH_FALLBACK_MS = 30_000;

/**
 * Re-fetches the server-rendered page when the workspace's activity or shifts
 * change. Realtime only delivers rows the signed-in manager may read (RLS).
 * Bursts collapse into one refresh, and a slow poll covers a dropped or
 * unavailable Realtime connection so the page never stays stale.
 */
export function useLiveRefresh(organizationId: string, channelKey: string) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refreshSoon = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        router.refresh();
      }, LIVE_REFRESH_DEBOUNCE_MS);
    };

    const filter = `organization_id=eq.${organizationId}`;
    const activityChannel = supabase
      .channel(`${channelKey}:activity_events`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "activity_events", filter },
        refreshSoon,
      )
      .subscribe();
    const sessionChannel = supabase
      .channel(`${channelKey}:work_sessions`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "work_sessions", filter },
        refreshSoon,
      )
      .subscribe();

    const poll = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, LIVE_REFRESH_FALLBACK_MS);

    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      supabase.removeChannel(activityChannel);
      supabase.removeChannel(sessionChannel);
    };
  }, [organizationId, channelKey, router]);
}
