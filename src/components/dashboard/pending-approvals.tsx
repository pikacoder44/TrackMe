"use client";

import { useState, useTransition } from "react";
import { CheckCircle2, UserCheck } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    id: string;
    message: string;
    type: "success" | "error";
  } | null>(null);

  // Re-sync when the server sends a fresh list (state adjusted during render).
  const [syncedFrom, setSyncedFrom] = useState(initialMembers);
  if (syncedFrom !== initialMembers) {
    setSyncedFrom(initialMembers);
    setMembers(initialMembers);
  }

  const handleApprove = (memberId: string) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await approveEmployee(memberId);
      if (res?.error) {
        setFeedback({
          id: memberId,
          message: "Could not approve this request. Please try again.",
          type: "error",
        });
      } else {
        setMembers((prev) => prev.filter((m) => m.id !== memberId));
        setFeedback({
          id: memberId,
          message: "Member approved.",
          type: "success",
        });
      }
    });
  };

  const handleReject = (memberId: string) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await rejectEmployee(memberId);
      if (res?.error) {
        setFeedback({
          id: memberId,
          message: "Could not decline this request. Please try again.",
          type: "error",
        });
      } else {
        setMembers((prev) => prev.filter((m) => m.id !== memberId));
        setFeedback({
          id: memberId,
          message: "Request declined.",
          type: "success",
        });
      }
    });
  };

  return (
    <Card className="animate-rise border-slate-200/80 bg-white shadow-sm">
      <CardHeader className="px-6 pt-6 sm:px-8">
        <div className="flex items-center justify-between gap-4">
          <CardTitle className="text-lg font-semibold text-slate-900">
            Member requests
          </CardTitle>
          <StatusBadge tone={members.length > 0 ? "warning" : "neutral"}>
            {members.length} waiting
          </StatusBadge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 px-6 pb-6 sm:px-8">
        {feedback && (
          <div
            role={feedback.type === "error" ? "alert" : "status"}
            className={`animate-rise flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium ${
              feedback.type === "success"
                ? "bg-emerald-50 text-emerald-800"
                : "bg-rose-50 text-rose-800"
            }`}
          >
            {feedback.type === "success" && (
              <CheckCircle2 aria-hidden="true" className="size-4" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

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

        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {members.map((m) => (
            <li
              key={m.id}
              className="flex flex-col justify-between gap-4 py-4 first:pt-0 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={m.fullName} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {m.fullName}
                  </p>
                  <p className="truncate text-sm text-slate-500">{m.email}</p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  className="h-9 rounded-lg px-4 text-sm"
                  disabled={isPending}
                  onClick={() => handleApprove(m.id)}
                >
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 rounded-lg border-slate-200 px-4 text-sm text-slate-700 hover:bg-slate-50"
                  disabled={isPending}
                  onClick={() => handleReject(m.id)}
                >
                  Decline
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
