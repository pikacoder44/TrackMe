"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ATTENDANCE_EVENT } from "@/components/extension-link";
import { createClient } from "@/lib/supabase/client";
import { isNewerAttendance } from "@/lib/attendance/freshness";
import type { AttendanceState } from "@/lib/attendance/types";

export const ATTENDANCE_POLL_MS = 30_000;

/**
 * The member's attendance as the server last confirmed it. The server is the
 * only source: changes arrive as command responses or as re-reads of
 * /api/v1/sessions/current. Realtime only says "something changed"; the
 * payload is never applied. A response is applied only if it is newer than
 * what is held (per-user revision), so a slow older answer can never undo a
 * newer one, including shift -> no shift -> new shift.
 *
 * If Realtime is down, polling (visible tab), focus, and reconnect keep it right.
 */
export function useAttendance(organizationId: string, initial: AttendanceState) {
  const router = useRouter();
  const [attendance, setAttendance] = useState(initial);
  const held = useRef(initial);
  const alive = useRef(true);

  const apply = useCallback((next: AttendanceState | null | undefined) => {
    if (!next || !isNewerAttendance(held.current, next)) return false;
    // The extension looks at the shift again at once.
    if (next.revision !== held.current.revision) window.dispatchEvent(new Event(ATTENDANCE_EVENT));
    held.current = next;
    if (alive.current) setAttendance(next);
    return true;
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/sessions/current", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { attendance?: AttendanceState };
      const before = held.current.revision;
      apply(body.attendance);
      // History and activity are server rendered: reload them when this person's own
      // shift changed, not for every shift in the team. -1 is the page's own first answer.
      if (before >= 0 && held.current.revision !== before) router.refresh();
    } catch {
      // Offline: keep what the server last confirmed.
    }
  }, [apply, router]);

  useEffect(() => {
    alive.current = true;
    void refresh();

    const supabase = createClient();
    const channel = supabase
      .channel(`attendance:${organizationId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "work_sessions",
          filter: `organization_id=eq.${organizationId}`,
        },
        () => void refresh(),
      )
      .subscribe();

    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, ATTENDANCE_POLL_MS);
    const onWake = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      alive.current = false;
      clearInterval(poll);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      supabase.removeChannel(channel);
    };
  }, [organizationId, refresh]);

  return { attendance, apply, refresh };
}
