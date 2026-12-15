"use client";

import { useEffect, useState } from "react";
import { formatSupabaseError } from "@/lib/supabase/error-utils";

interface HealthResponse {
  status?: string;
  reason?: string;
}

export function SupabaseHealthBanner() {
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;

    async function checkHealth() {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        const result = (await response.json()) as HealthResponse;
        if (!disposed) {
          setReason(
            response.ok
              ? null
              : result.reason || "Supabase health check failed.",
          );
        }
      } catch (error: unknown) {
        if (!disposed) setReason(formatSupabaseError(error));
      }
    }

    void checkHealth();
    const intervalId = window.setInterval(() => void checkHealth(), 30_000);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
    };
  }, []);

  if (!reason) return null;

  return (
    <div
      role="alert"
      className="w-full border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-center text-sm text-destructive"
    >
      <span className="font-semibold">Database unavailable:</span> {reason}
    </div>
  );
}
