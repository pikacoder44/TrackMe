"use client";

import { FIELD_CLASS } from "@/components/ui/input";
import { useRef, useState, useTransition } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFeedback } from "@/components/ui/feedback";
import { actionFailureMessage } from "@/lib/action-error";
import { logManualTimeEntry } from "@/app/dashboard/actions";

interface Project {
  id: string;
  name: string;
}

interface ManualTimeDialogProps {
  organizationId: string;
  projects: Project[];
}

export function ManualTimeDialog({
  organizationId,
  projects,
}: ManualTimeDialogProps) {
  const feedback = useFeedback();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // Kept until the server confirms what it stored, so trying again can't add the time twice.
  const submissionId = useRef<string | null>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    setError(null);
    const formData = new FormData(event.currentTarget);
    const hours = Number(formData.get("durationHours"));
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
      setError("Enter a duration between 0.25 and 24 hours.");
      return;
    }
    formData.append("organizationId", organizationId);
    submissionId.current ??= crypto.randomUUID();
    formData.append("submissionId", submissionId.current);

    startTransition(async () => {
      try {
        const res = await logManualTimeEntry(formData);
        if (res.code === "already_saved") {
          submissionId.current = null;
          setError(res.error);
        } else if (res.error) {
          setError("Could not save your time. Please try again.");
        } else {
          submissionId.current = null;
          setOpen(false);
          feedback.success("Time logged.");
        }
      } catch (err) {
        setError(actionFailureMessage(err));
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !isPending && setOpen(next)}>
      <DialogTrigger
        render={
          <Button size="sm" className="h-10 rounded-lg px-4">
            Log time
          </Button>
        }
      />
      <DialogContent className="rounded-lg border-slate-200 bg-card p-5 sm:max-w-md sm:p-6">
        <DialogHeader>
          <DialogTitle>Log work time</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="modal-projectId" className="text-sm font-medium">
              Project
            </label>
            <select
              id="modal-projectId"
              name="projectId"
              className={FIELD_CLASS}
            >
              <option value="">No Project (General)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="durationHours" className="text-sm font-medium">
              Duration (Hours)
            </label>
            <Input
              id="durationHours"
              name="durationHours"
              type="number"
              step="0.25"
              min="0.25"
              max="24"
              placeholder="1.5"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="description" className="text-sm font-medium">
              Description
            </label>
            <Input
              id="description"
              name="description"
              placeholder="What did you work on?"
              required
            />
          </div>

          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-lg border-slate-200"
              disabled={isPending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="h-10 rounded-lg px-4"
              loading={isPending}
            >
              {isPending ? "Saving..." : "Save entry"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
