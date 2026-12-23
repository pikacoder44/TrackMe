import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/ui/feedback";
import { claimNotice, dueShiftNotice, ENDING_SOON_MS } from "@/lib/attendance/shift-notices";
import type { AttendanceState } from "@/lib/attendance/types";

/**
 * Says once that the shift is about to end and that it ended, and asks the
 * server for the new state at that moment. It never ends the shift itself: the
 * server does, whether or not this page is open.
 */
export function useShiftNotices(attendance: AttendanceState, refresh: () => Promise<void>) {
  const { info } = useFeedback();
  const router = useRouter();

  useEffect(() => {
    // The answer arrived about now, so this maps the device clock to the server's.
    const skew = Date.parse(attendance.asOf) - Date.now();
    const timers: ReturnType<typeof setTimeout>[] = [];
    const announce = () => {
      // Hidden tab: wait until the member can see it.
      if (document.visibilityState !== "visible") return;
      const notice = dueShiftNotice(attendance, Date.now() + skew);
      if (!notice || !claimNotice(notice.key)) return;
      info(notice.text);
      if (notice.kind === "ended") router.refresh(); // today's shifts are server rendered
    };
    announce();
    document.addEventListener("visibilitychange", announce);

    const endsAt = attendance.session?.endsAt;
    if (endsAt) {
      const left = Date.parse(endsAt) - Date.now() - skew;
      if (left > ENDING_SOON_MS) timers.push(setTimeout(announce, left - ENDING_SOON_MS + 500));
      if (left > 0) timers.push(setTimeout(() => void refresh(), left + 1000));
    }
    return () => {
      document.removeEventListener("visibilitychange", announce);
      timers.forEach(clearTimeout);
    };
  }, [attendance, info, refresh, router]);
}
