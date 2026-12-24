"use client";

import { useFormStatus } from "react-dom";
import { useLinkStatus } from "next/link";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** Shows a spinner over its content. The content keeps its space, so nothing moves. */
export function PendingOverlay({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return (
    <span className="relative inline-flex items-center" aria-busy={pending || undefined}>
      <span className={cn("inline-flex items-center gap-1.5", pending && "opacity-30")}>{children}</span>
      {pending && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Spinner />
          <span className="sr-only">Loading</span>
        </span>
      )}
    </span>
  );
}

/** Label of a link whose page has no skeleton of its own (filters, tabs, paging). Goes inside the Link. */
export function LinkLabel({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return <PendingOverlay pending={pending}>{children}</PendingOverlay>;
}

/**
 * Submit button of a form that navigates or posts to a Server Action. With several
 * in one form, give each a name and value: only the pressed one shows the spinner.
 */
export function SubmitButton({
  pendingLabel,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { pendingLabel: string }) {
  const { pending, data } = useFormStatus();
  const pressed = pending && (!props.name || data?.get(props.name) === props.value);
  return (
    <Button {...props} type="submit" disabled={pending} loading={pressed}>
      {pressed ? pendingLabel : children}
    </Button>
  );
}
