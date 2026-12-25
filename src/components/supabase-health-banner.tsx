"use client";

import { useEffect, useState } from "react";

const CHECK_MS = 30_000;
const RECHECK_MS = 5_000;
/** One slow or dropped check is routine. Two in a row is worth telling people about. */
const FAILURES_TO_SHOW = 2;

export function SupabaseHealthBanner() {
  const [down, setDown] = useState(false);

  useEffect(() => {
    let disposed = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;

    async function checkHealth() {
      // A hidden tab has nobody to tell; it looks again when its next turn comes.
      if (document.visibilityState === "visible") {
        let ok = false;
        try {
          const response = await fetch("/api/health", { cache: "no-store" });
          // An unread answer keeps its connection open.
          await response.text();
          ok = response.ok;
        } catch {
          // Counted as a failure below.
        }
        if (disposed) return;
        failures = ok ? 0 : failures + 1;
        setDown(failures >= FAILURES_TO_SHOW);
      }
      timer = setTimeout(() => void checkHealth(), failures ? RECHECK_MS : CHECK_MS);
    }

    void checkHealth();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, []);

  if (!down) return null;

  return (
    <div
      role="alert"
      className="w-full border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900"
    >
      TrackMe may be temporarily unavailable. Please try again shortly.
    </div>
  );
}
