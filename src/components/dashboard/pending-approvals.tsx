"use client";

import { useState } from "react";
import { UserCheck } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { useFeedback } from "@/components/ui/feedback";
import { approveEmployee, rejectEmployee } from "@/app/dashboard/actions";

export interface PendingMember {
  id: string;
  userId: string;
  fullName: string;
  username: string;
  email: string;
  createdAt: string;
}

interface PendingApprovalsProps {
  pendingMembers: PendingMember[];
  loadError?: boolean;
}

export function PendingApprovals({
  pendingMembers: initialMembers,
  loadError = false,
}: PendingApprovalsProps) {
  const [members, setMembers] = useState<PendingMember[]>(initialMembers);
  const feedback = useFeedback();
  const [approvingId, setApprovingId] = useState<string | null>(null);

  // Re-sync when the server sends a fresh list (state adjusted during render).
  const [syncedFrom, setSyncedFrom] = useState(initialMembers);
  if (syncedFrom !== initialMembers) {
    setSyncedFrom(initialMembers);
    setMembers(initialMembers);
  }

  const handleApprove = async (member: PendingMember) => {
    if (approvingId) return;
    setApprovingId(member.id);
    let failed = false;
    try {
      failed = Boolean((await approveEmployee(member.id))?.error);
    } catch {
      failed = true;
    }
    setApprovingId(null);
    if (failed) {
      feedback.error({
        title: "Could not approve this request",
        message: `${member.fullName} was not approved. Please try again.`,
        retry: () => void handleApprove(member),
      });
    } else {
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      feedback.success(`${member.fullName} approved.`);
    }
  };

  const handleReject = (member: PendingMember) => {
    feedback.confirm({
      title: `Decline ${member.fullName}?`,
      description: "They will not join your team. They can ask again with the Team Code.",
      confirmLabel: "Decline request",
      tone: "danger",
      successMessage: "Request declined.",
      errorMessage: "The request was not declined. Please try again.",
      onConfirm: async () => {
        const res = await rejectEmployee(member.id);
        if (res?.error) return res;
        setMembers((prev) => prev.filter((m) => m.id !== member.id));
      },
    });
  };

  return (
    <Panel
      title="Member requests"
      action={
        <StatusBadge tone={members.length > 0 ? "warning" : "neutral"}>
          {members.length} waiting
        </StatusBadge>
      }
    >
      <div className="space-y-4">
        {members.length === 0 && (
          <EmptyState
            icon={UserCheck}
            title={loadError ? "Requests could not be loaded" : "No requests waiting"}
            description={
              loadError
                ? "Refresh the page and try again."
                : "New members who join with your Team Code show up here."
            }
            className="py-6"
          />
        )}

        <ul className="divide-y divide-slate-100 ">
          {members.map((m) => (
            <li
              key={m.id}
              className="flex flex-col justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={m.fullName} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {m.fullName}
                  </p>
                  <p className="truncate text-sm text-slate-500">{m.email}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  className="h-8 flex-1 rounded-lg px-4 text-sm"
                  loading={approvingId === m.id}
                  disabled={approvingId !== null}
                  onClick={() => void handleApprove(m)}
                >
                  {approvingId === m.id ? "Approving..." : "Approve"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 flex-1 rounded-lg border-slate-200 px-4 text-sm text-slate-700 hover:bg-slate-50"
                  disabled={approvingId !== null}
                  onClick={() => handleReject(m)}
                >
                  Decline
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
