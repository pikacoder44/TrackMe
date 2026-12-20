"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function ExtensionConnect() {
  const [code, setCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function getCode() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/extension/pair", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.code) {
        throw new Error("Could not get a code. Please try again.");
      }
      setCode(`${data.code.slice(0, 4)}-${data.code.slice(4)}`);
    } catch (err) {
      setCode(null);
      setError(
        err instanceof Error ? err.message : "Could not get a code. Try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-6 rounded-2xl border border-slate-200/80 bg-slate-50/60 p-5 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-lg font-semibold">Connect your extension</h2>
      <p className="mt-1 text-sm text-slate-600">
        Get a code, then enter it in the extension. It works once for 5 minutes.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <Button
          type="button"
          onClick={getCode}
          disabled={loading}
          className="h-11 rounded-xl"
        >
          {loading ? "Getting code..." : code ? "Get a new code" : "Get code"}
        </Button>
        {code && (
          <span
            aria-live="polite"
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-mono text-xl font-semibold tracking-widest"
          >
            {code}
          </span>
        )}
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </div>
  );
}
