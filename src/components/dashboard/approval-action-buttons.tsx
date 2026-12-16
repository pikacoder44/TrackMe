"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import {
  approveTimeEntry,
  rejectTimeEntry,
} from "@/app/manager/members/actions";

interface ApprovalActionButtonsProps {
  entryId: string;
  organizationId: string;
}

export function ApprovalActionButtons({
  entryId,
  organizationId,
}: ApprovalActionButtonsProps) {
  const [isPending, startTransition] = useTransition();

  function handleApprove() {
    startTransition(async () => {
      await approveTimeEntry(entryId, organizationId);
    });
  }

  function handleReject() {
    startTransition(async () => {
      await rejectTimeEntry(entryId, organizationId);
    });
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        className="h-9 rounded-lg border-slate-200 px-4 text-sm text-slate-700 hover:bg-slate-50"
        disabled={isPending}
        onClick={handleReject}
      >
        Decline
      </Button>
      <Button
        size="sm"
        className="h-9 rounded-lg bg-slate-900 px-4 text-sm text-white hover:bg-slate-700"
        disabled={isPending}
        onClick={handleApprove}
      >
        Approve
      </Button>
    </div>
  );
}
