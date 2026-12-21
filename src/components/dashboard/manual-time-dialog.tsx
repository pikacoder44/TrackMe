"use client";

import { useState, useTransition } from "react";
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
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const formData = new FormData(event.currentTarget);
    formData.append("organizationId", organizationId);

    startTransition(async () => {
      const res = await logManualTimeEntry(formData);
      if (res?.error) {
        setError("Could not save your time. Please try again.");
      } else {
        setOpen(false);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" className="h-10 rounded-lg px-4">
            Log time
          </Button>
        }
      />
      <DialogContent className="rounded-xl border-slate-200/80 bg-white p-5 sm:max-w-md sm:p-6">
        <DialogHeader>
          <DialogTitle>Log work time</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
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
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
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
            <Input className="h-10 rounded-lg"
              id="durationHours"
              name="durationHours"
              type="number"
              step="0.25"
              min="0.25"
              placeholder="1.5"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="description" className="text-sm font-medium">
              Description
            </label>
            <Input className="h-10 rounded-lg"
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
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="h-10 rounded-lg px-4"
              disabled={isPending}
            >
              {isPending ? "Logging..." : "Save Entry"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
