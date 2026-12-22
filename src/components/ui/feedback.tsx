"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleAlert, Info, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";

/**
 * One place for feedback after an action:
 *  - toast (success / info): light, non-blocking, disappears on its own
 *  - error dialog: needs attention, stays until dismissed, can offer "Try again"
 *  - confirm dialog: explains the action first; stays open (with a spinner) while it runs
 * Ordinary field mistakes belong inline next to the field, not here.
 */

/** `silent` means the caller already showed the failure; no error dialog is added. */
type Result = { error?: string; silent?: boolean } | null | undefined | void;

export interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  /** Runs when the person confirms. Return `{ error }` (or throw) when it fails. */
  onConfirm: () => Promise<Result> | Result;
  /** Shown as a toast once `onConfirm` has succeeded. */
  successMessage?: string;
  /** Plain-language failure text. Raw server messages are never shown. */
  errorMessage?: string;
}

export interface ErrorOptions {
  title?: string;
  message: string;
  retry?: () => void;
}

interface Toast {
  id: number;
  tone: "success" | "info";
  message: string;
}

interface Feedback {
  success: (message: string) => void;
  info: (message: string) => void;
  error: (options: ErrorOptions) => void;
  confirm: (options: ConfirmOptions) => void;
}

const FeedbackContext = createContext<Feedback | null>(null);

export const GENERIC_ERROR = "That did not go through. Please try again.";
const TOAST_MS = 4500;

export function useFeedback(): Feedback {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error("useFeedback needs <FeedbackProvider>");
  return value;
}

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [errorState, setErrorState] = useState<ErrorOptions | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null);
  const [running, setRunning] = useState(false);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (tone: Toast["tone"], message: string) => {
      const id = ++nextId.current;
      setToasts((current) => [...current.slice(-2), { id, tone, message }]);
      setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const error = useCallback((options: ErrorOptions) => setErrorState(options), []);

  const confirm = useCallback(
    (options: ConfirmOptions) => {
      setConfirmState(options);
    },
    [],
  );

  const feedback = useMemo<Feedback>(
    () => ({
      success: (message) => push("success", message),
      info: (message) => push("info", message),
      error,
      confirm,
    }),
    [push, error, confirm],
  );

  async function runConfirmed() {
    const options = confirmState;
    if (!options || running) return;
    setRunning(true);
    let failed = false;
    let silent = false;
    try {
      const result = await options.onConfirm();
      failed = Boolean(result && typeof result === "object" && result.error);
      silent = Boolean(failed && result && typeof result === "object" && result.silent);
    } catch {
      failed = true;
    }
    setRunning(false);
    setConfirmState(null);
    if (failed && silent) return;
    if (failed) {
      setErrorState({
        message: options.errorMessage ?? GENERIC_ERROR,
        retry: () => setConfirmState(options),
      });
    } else if (options.successMessage) {
      push("success", options.successMessage);
    }
  }

  const tone = confirmState?.tone ?? "default";

  return (
    <FeedbackContext.Provider value={feedback}>
      {children}

      <div
        className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-4 sm:items-end"
        aria-live="polite"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className="animate-rise pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-lg border border-slate-200 bg-popover py-2.5 pr-2 pl-3 text-sm text-slate-900 shadow-lg"
          >
            {toast.tone === "success" ? (
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-emerald-700" />
            ) : (
              <Info aria-hidden="true" className="size-4 shrink-0 text-accent-foreground" />
            )}
            <span className="min-w-0 flex-1">{toast.message}</span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => dismiss(toast.id)}
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        ))}
      </div>

      <Dialog
        open={confirmState !== null}
        onOpenChange={(open) => {
          if (!open && !running) setConfirmState(null);
        }}
      >
        <DialogContent showCloseButton={false} role="alertdialog" className={dialogClass}>
          <div className="flex items-start gap-3">
            <IconTile icon={tone === "danger" ? AlertTriangle : CircleAlert} tone={tone === "danger" ? "danger" : "brand"} />
            <div className="min-w-0 space-y-1">
              <DialogTitle>{confirmState?.title}</DialogTitle>
              <DialogDescription>{confirmState?.description}</DialogDescription>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              disabled={running}
              onClick={() => setConfirmState(null)}
            >
              {confirmState?.cancelLabel ?? "Cancel"}
            </Button>
            <Button
              loading={running}
              className={tone === "danger" ? "bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-400" : undefined}
              onClick={() => void runConfirmed()}
            >
              {confirmState?.confirmLabel}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={errorState !== null} onOpenChange={(open) => !open && setErrorState(null)}>
        <DialogContent showCloseButton={false} role="alertdialog" className={dialogClass}>
          <div className="flex items-start gap-3">
            <IconTile icon={CircleAlert} tone="danger" />
            <div className="min-w-0 space-y-1">
              <DialogTitle>{errorState?.title ?? "Something went wrong"}</DialogTitle>
              <DialogDescription>{errorState?.message}</DialogDescription>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setErrorState(null)}>
              Close
            </Button>
            {errorState?.retry && (
              <Button
                onClick={() => {
                  const retry = errorState.retry;
                  setErrorState(null);
                  retry?.();
                }}
              >
                Try again
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </FeedbackContext.Provider>
  );
}

const dialogClass = cn("shadow-xl max-h-[85dvh] gap-5 overflow-y-auto p-5 sm:max-w-md");
