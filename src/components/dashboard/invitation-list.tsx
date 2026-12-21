"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { respondToInvitation } from "@/app/pending/actions";

export function InvitationList({
  invitations,
}: {
  invitations: { id: string; teamName: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const answer = (id: string, accept: boolean) => {
    setError(null);
    startTransition(async () => {
      const res = await respondToInvitation(id, accept);
      if (!res.ok) setError(res.error);
      router.refresh();
    });
  };

  return (
    <section
      aria-labelledby="team-invitations"
      className="mb-6 space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm"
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
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3"
          >
            <span className="text-sm text-slate-700">{invite.teamName}</span>
            <span className="flex gap-2">
              <Button size="sm" disabled={pending} onClick={() => answer(invite.id, true)}>
                Accept
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => answer(invite.id, false)}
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
