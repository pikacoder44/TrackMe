"use client";

import { useFormStatus } from "react-dom";
import { logout } from "@/app/auth/actions";
import { SignOutIcon } from "@/components/dashboard/app-shell";
import { SubmitButton } from "@/components/ui/pending";
import { Spinner } from "@/components/ui/spinner";

function SidebarSubmit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending || undefined}
      className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-80"
      aria-label={pending ? "Signing out" : "Sign out"}
    >
      {pending ? <Spinner /> : <SignOutIcon />}
      <span>{pending ? "Signing out..." : "Sign out"}</span>
    </button>
  );
}

export function SignOutButton() {
  return (
    <form action={logout}>
      <SidebarSubmit />
    </form>
  );
}

/** The wide version on the waiting page. */
export function SignOutFormButton() {
  return (
    <form action={logout}>
      <SubmitButton
        variant="outline"
        size="sm"
        pendingLabel="Signing out..."
        className="h-10 w-full rounded-lg border-slate-200 text-sm "
      >
        Sign out to use another account
      </SubmitButton>
    </form>
  );
}
