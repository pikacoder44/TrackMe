"use client";

import { useState, useTransition } from "react";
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
}

export function PendingApprovals({
  pendingMembers: initialMembers,
}: PendingApprovalsProps) {
  const [members, setMembers] = useState<PendingMember[]>(initialMembers);
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    id: string;
    message: string;
    type: "success" | "error";
  } | null>(null);

  if (members.length === 0) {
    return null;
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
    <Card className="border-slate-200/80 bg-white shadow-sm">
      <CardHeader className="px-6 pt-6 sm:px-8">
        <div className="flex items-center justify-between gap-4">
          <CardTitle className="text-lg font-semibold text-slate-900">
            Member requests
          </CardTitle>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium tabular-nums text-slate-600">
            {members.length}
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 px-6 pb-6 sm:px-8">
        {feedback && (
          <div
            className={`rounded-xl px-4 py-3 text-sm font-medium ${
              feedback.type === "success"
                ? "bg-emerald-50 text-emerald-800"
                : "bg-rose-50 text-rose-800"
            }`}
          >
            <span>{feedback.message}</span>
          </div>
        )}

        <ul className="divide-y divide-slate-100">
          {members.map((m) => (
            <li
              key={m.id}
              className="flex flex-col justify-between gap-4 py-4 first:pt-0 sm:flex-row sm:items-center"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm text-slate-900">
                    {m.fullName}
                  </span>
                  <span className="truncate text-xs text-slate-500">
                    @{m.username}
                  </span>
                </div>
                <div className="mt-1 text-sm text-slate-500">
                  <span>{m.email}</span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  variant="default"
                  className="h-9 rounded-lg bg-slate-900 px-4 text-sm text-white hover:bg-slate-700"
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
