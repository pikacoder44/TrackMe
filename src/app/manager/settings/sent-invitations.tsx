"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { revokeInvitationAction } from "./actions";

export interface SentInvitation {
  id: string;
  email: string;
  status: string;
  expires_at: string;
}

const LABEL: Record<string, string> = {
  pending: "Waiting",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Cancelled",
  expired: "Expired",
};

export function SentInvitations({
  organizationId,
  invitations,
}: {
  organizationId: string;
  invitations: SentInvitation[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const cancel = (id: string) => {
    setError(null);
    startTransition(async () => {
      const res = await revokeInvitationAction(organizationId, id);
      if (res?.error) setError(res.error);
      router.refresh();
    });
  };

  return (
    <Card className="border-slate-200/80 bg-white shadow-sm">
      <CardHeader>
        <CardTitle className="text-base">Sent invitations</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {error && (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        )}
        {invitations.length === 0 ? (
          <p className="text-sm text-slate-500">No invitations yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {invitations.map((i) => {
              const stale = i.status === "pending" && new Date(i.expires_at) <= new Date();
              const status = stale ? "expired" : i.status;
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="break-all text-sm text-slate-800">{i.email}</span>
                  <span className="flex items-center gap-3">
                    <span className="text-xs text-slate-500">{LABEL[status] ?? status}</span>
                    {status === "pending" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        aria-label={`Cancel invitation for ${i.email}`}
                        onClick={() => cancel(i.id)}
                      >
                        Cancel
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
