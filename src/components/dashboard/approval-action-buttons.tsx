"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useFeedback } from "@/components/ui/feedback";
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
  const feedback = useFeedback();
  const [approving, setApproving] = useState(false);

  async function handleApprove() {
    if (approving) return;
    setApproving(true);
    let failed = false;
    try {
      const result = await approveTimeEntry(entryId, organizationId);
      failed = Boolean(result?.error);
    } catch {
      failed = true;
    }
    setApproving(false);
    if (failed) {
      feedback.error({
        title: "Could not approve these hours",
        message: "Nothing was changed. Please try again.",
        retry: handleApprove,
      });
    } else {
      feedback.success("Hours approved.");
    }
  }

  function handleReject() {
    feedback.confirm({
      title: "Decline these hours?",
      description: "They will not count toward the member's hours. The member can see this in their work history.",
      confirmLabel: "Decline hours",
      tone: "danger",
      successMessage: "Hours declined.",
      errorMessage: "Nothing was changed. Please try again.",
      onConfirm: () => rejectTimeEntry(entryId, organizationId),
    });
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        className="h-9 rounded-lg border-slate-200 px-4 text-sm text-slate-700 hover:bg-slate-50"
        disabled={approving}
        onClick={handleReject}
        title="Mark these hours as not approved"
      >
        Decline
      </Button>
      <Button
        size="sm"
        className="h-9 rounded-lg px-4 text-sm"
        loading={approving}
        onClick={handleApprove}
        title="Confirm these hours are correct"
      >
        {approving ? "Approving..." : "Approve"}
      </Button>
    </div>
  );
}
