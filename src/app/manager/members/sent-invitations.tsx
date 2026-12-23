"use client";

import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { revokeInvitationAction } from "@/app/manager/settings/actions";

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
  const feedback = useFeedback();

  const cancel = (id: string, email: string) => {
    feedback.confirm({
      title: "Cancel this invitation?",
      description: `${email} will no longer be able to join with this invitation. You can send a new one later.`,
      confirmLabel: "Cancel invitation",
      cancelLabel: "Keep it",
      tone: "danger",
      successMessage: "Invitation cancelled.",
      errorMessage: "The invitation was not cancelled. Please try again.",
      onConfirm: async () => {
        const res = await revokeInvitationAction(organizationId, id);
        router.refresh();
        return res;
      },
    });
  };

  return (
    <Panel id="sent" title="Sent invitations" flush>
      <div className="px-4 py-2 sm:px-5">
        {invitations.length === 0 ? (
          <p className="py-3 text-sm text-slate-500">No invitations yet.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {invitations.map((i) => {
              const stale = i.status === "pending" && new Date(i.expires_at) <= new Date();
              const status = stale ? "expired" : i.status;
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span className="break-all text-sm text-slate-800">{i.email}</span>
                  <span className="flex items-center gap-3">
                    <span className="text-xs text-slate-500">{LABEL[status] ?? status}</span>
                    {status === "pending" && (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Cancel invitation for ${i.email}`}
                        onClick={() => cancel(i.id, i.email)}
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
      </div>
    </Panel>
  );
}
