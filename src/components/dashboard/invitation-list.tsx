"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { respondToInvitation } from "@/app/pending/actions";
import { actionFailureMessage } from "@/lib/action-error";

export function InvitationList({
  invitations,
}: {
  invitations: { id: string; teamName: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  /** The invitation and answer being sent, for the spinner on that button. */
  const [sending, setSending] = useState<string | null>(null);

  const answer = (id: string, accept: boolean) => {
    if (pending) return;
    setError(null);
    setSending(id + accept);
    startTransition(async () => {
      try {
        const res = await respondToInvitation(id, accept);
        if (!res.ok) setError(res.error);
      } catch (err) {
        setError(actionFailureMessage(err));
        return;
      }
      // Still pending until the list is up to date, so nobody answers twice.
      startTransition(() => router.refresh());
    });
  };
  const button = (id: string, accept: boolean) => ({
    disabled: pending,
    loading: pending && sending === id + accept,
    onClick: () => answer(id, accept),
  });

  return (
    <section
      aria-labelledby="team-invitations"
      className="mb-6 space-y-3 rounded-lg border border-slate-200 bg-card p-5 text-left "
    >
      <h2 id="team-invitations" className="text-sm font-semibold text-slate-900">
        Team invitations
      </h2>
      {error && (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      )}
      <ul className="space-y-2">
        {invitations.map((invite) => (
          <li
            key={invite.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3"
          >
            <span className="text-sm text-slate-700">{invite.teamName}</span>
            <span className="flex gap-2">
              <Button size="sm" {...button(invite.id, true)}>
                Accept
              </Button>
              <Button
                size="sm"
                variant="outline"
                {...button(invite.id, false)}
              >
                Decline
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
