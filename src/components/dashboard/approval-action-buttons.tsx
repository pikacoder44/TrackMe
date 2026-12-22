"use client";

import { useState, useTransition } from "react";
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
  const [failed, setFailed] = useState(false);

  function handleApprove() {
    startTransition(async () => {
      const result = await approveTimeEntry(entryId, organizationId);
      setFailed(Boolean(result?.error));
    });
  }

  function handleReject() {
    startTransition(async () => {
      const result = await rejectTimeEntry(entryId, organizationId);
      setFailed(Boolean(result?.error));
    });
  }

  return (
    <div className="flex flex-col items-start gap-1.5 sm:items-end">
    <div className="flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        className="h-9 rounded-lg border-slate-200 px-4 text-sm text-slate-700 hover:bg-slate-50"
        disabled={isPending}
        onClick={handleReject}
        title="Mark these hours as not approved"
      >
        Decline
      </Button>
      <Button
        size="sm"
        className="h-9 rounded-lg px-4 text-sm"
        disabled={isPending}
        onClick={handleApprove}
        title="Confirm these hours are correct"
      >
        Approve
      </Button>
    </div>
    {failed && (
      <p role="alert" className="text-xs text-rose-700">
        That did not go through. Please try again.
      </p>
    )}
    </div>
  );
}
