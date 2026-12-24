"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** Shown when a page fails to load. The details stay in the server log. */
export default function ErrorScreen({ error, retry }: { error: Error; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-xl font-semibold text-slate-900">This page didn&apos;t load</h1>
      <p className="text-sm text-slate-500">Check your connection, then try again.</p>
      <Button type="button" onClick={() => retry()}>
        Try again
      </Button>
    </main>
  );
}
