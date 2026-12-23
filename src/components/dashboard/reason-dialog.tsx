"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { GENERIC_ERROR, useFeedback } from "@/components/ui/feedback";

export const MIN_REASON = 5;

interface ReasonDialogProps {
  /** Text of the button that opens it. */
  trigger: string;
  /** Names the trigger for screen readers when several look the same. */
  triggerLabel?: string;
  title: string;
  description: string;
  confirmLabel: string;
  successMessage: string;
  danger?: boolean;
  /** Extra fields. Their values arrive in `onConfirm` through the form. */
  children?: React.ReactNode;
  onConfirm: (reason: string, form: FormData) => Promise<{ error?: string }>;
}

/** Every manager change to recorded work goes through this: what happens, and a required reason. */
export function ReasonDialog({
  trigger, triggerLabel, title, description, confirmLabel, successMessage, danger, children, onConfirm,
}: ReasonDialogProps) {
  const feedback = useFeedback();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const reason = String(form.get("reason") ?? "").trim();
    if (reason.length < MIN_REASON) {
      setError("Add a short reason.");
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const res = await onConfirm(reason, form);
        if (res.error) {
          setError(res.error);
          return;
        }
        setOpen(false);
        feedback.success(successMessage);
      } catch {
        setError(GENERIC_ERROR);
      }
    });
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={triggerLabel}
        className={danger ? "border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800" : undefined}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {trigger}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !isPending && setOpen(next)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto p-5 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            {children}
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Reason
              <Input name="reason" required maxLength={500} placeholder="Why are you making this change?" />
            </label>
            {error && (
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" disabled={isPending} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                loading={isPending}
                className={danger ? "bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-400" : undefined}
              >
                {confirmLabel}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
