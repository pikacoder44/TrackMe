"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { ActivityDisclosure } from "@/components/install/activity-disclosure";
import { Button } from "@/components/ui/button";
import { createAskExtension, syncExtension, type ExtensionState } from "@/lib/extension-link";

/** Fired on the window when the member's shift changes, so tracking follows at once. */
export const ATTENDANCE_EVENT = "trackme:attendance";
const RECHECK_MS = 30_000;

let state: ExtensionState | null = null;
let account: string | null = null; // who `state` is about
const listeners = new Set<() => void>();
function setState(next: ExtensionState) {
  state = next;
  listeners.forEach((l) => l());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

let running: Promise<void> | null = null;
let again = false;
let agreedNext: string | null = null;
/** One pass at a time; a request made meanwhile runs one more. */
function connect(agreedFor: string | null = null): Promise<void> {
  agreedNext ??= agreedFor;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const agree = agreedNext;
      agreedNext = null;
      // A short question first, so a browser without the extension costs no server call.
      if (!(await createAskExtension(1500)({ type: "ping" }))) {
        setState("unavailable");
        continue;
      }
      const reply = await syncExtension(createAskExtension(), agree);
      if (reply) {
        account = reply.userId ?? null;
        setState(reply.state);
      }
      else if (state && state !== "unavailable") setState("reconnecting");
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** In the root layout, so sign-in, sign-out and account changes all reach the extension. */
export function ExtensionLink() {
  const pathname = usePathname();
  // The extension's own sign-in window connects by itself.
  const skip = pathname.startsWith("/extension/authorize");

  useEffect(() => {
    if (!skip) void connect();
  }, [pathname, skip]);

  useEffect(() => {
    if (skip) return;
    const check = () => {
      if (document.visibilityState === "visible") void connect();
    };
    const onReady = (event: MessageEvent) => {
      if (event.source === window && event.data?.source === "trackme-extension" && event.data.ready) void connect();
    };
    window.addEventListener("message", onReady);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener(ATTENDANCE_EVENT, check);
    // Retries after a drop, and notices a connection that ended. Only while an extension has answered.
    const timer = setInterval(() => {
      if (state && state !== "unavailable") check();
    }, RECHECK_MS);
    return () => {
      window.removeEventListener("message", onReady);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener(ATTENDANCE_EVENT, check);
      clearInterval(timer);
    };
  }, [skip]);

  return null;
}

const TEXT: Partial<Record<ExtensionState, string>> = {
  unavailable: "Not available",
  connecting: "Connecting",
  connected: "Connected",
  waiting: "Connected. Tracking starts after approval.",
  reconnecting: "Reconnecting",
  auth_required: "Authentication required",
  disconnected: "Disconnected in the extension",
};

/** The member's view of the connection. It says nothing about being clocked in. */
export function ExtensionStatus() {
  const current = useSyncExternalStore(subscribe, () => state, () => null);
  const retry = useCallback(async () => {
    await createAskExtension()({ type: "retry", userId: account });
    await connect();
  }, []);

  if (current === "consent_required") {
    return (
      <section aria-label="Activity tracking" className="mb-4 space-y-3 rounded-lg border border-slate-200 bg-card p-5">
        <h2 className="text-lg font-semibold text-slate-900">Turn on activity tracking</h2>
        <ActivityDisclosure />
        <Button type="button" onClick={() => void connect(account)} className="h-11 rounded-lg">
          Agree and turn on tracking
        </Button>
      </section>
    );
  }

  const text = current ? TEXT[current] : undefined;
  if (!text) return null;
  return (
    <p role="status" className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-600">
      <span>
        Browser extension: <strong className="font-medium text-slate-900">{text}</strong>
      </span>
      {(current === "auth_required" || current === "disconnected") && (
        <Button type="button" variant="outline" size="sm" onClick={() => void retry()}>
          {current === "disconnected" ? "Reconnect" : "Try again"}
        </Button>
      )}
      {current === "unavailable" && (
        <Link href="/extension" className="underline underline-offset-2">
          Install
        </Link>
      )}
    </p>
  );
}
