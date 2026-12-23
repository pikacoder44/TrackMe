"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ActivityDisclosure } from "@/components/install/activity-disclosure";
import { useFeedback } from "@/components/ui/feedback";

export function ExtensionConnect() {
  const [code, setCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const feedback = useFeedback();

  async function getCode() {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/extension/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The button below says "Agree"; the server gives no code without it.
        body: JSON.stringify({ agreed: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.code) {
        throw new Error("Could not get a code. Please try again.");
      }
      setCode(`${data.code.slice(0, 4)}-${data.code.slice(4)}`);
      feedback.success("Code ready. Enter it in the extension.");
    } catch {
      setCode(null);
      feedback.error({
        title: "Could not get a code",
        message: "Check your connection, then try again.",
        retry: () => void getCode(),
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50/60 p-5 ">
      <h2 className="text-lg font-semibold">Connect your extension</h2>
      <p className="mt-1 text-sm text-slate-600">
        Get a code, then enter it in the extension. It works once for 5 minutes.
      </p>
      <div className="mt-4">
        <ActivityDisclosure />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <Button
          type="button"
          onClick={getCode}
          loading={loading}
          className="h-11 rounded-lg"
        >
          {loading ? "Getting code..." : code ? "Agree and get a new code" : "Agree and get code"}
        </Button>
        {code && (
          <span
            aria-live="polite"
            className="rounded-lg border border-slate-200 bg-card px-4 py-2 font-mono text-xl font-semibold tracking-widest"
          >
            {code}
          </span>
        )}
      </div>
    </div>
  );
}
