"use client";

import { ReasonDialog } from "@/components/dashboard/reason-dialog";
import { removeMemberAction } from "./actions";

export function RemoveMemberButton({
  organizationId,
  userId,
  name,
}: {
  organizationId: string;
  userId: string;
  name: string;
}) {
  return (
    <ReasonDialog
      danger
      trigger="Remove"
      triggerLabel={`Remove ${name} from the team`}
      title={`Remove ${name} from the team?`}
      description="They lose access to this team right away, and an open shift is ended now. Their account and work history are kept, and you can invite them again later."
      confirmLabel="Remove member"
      successMessage={`${name} was removed from the team.`}
      onConfirm={(reason) => removeMemberAction(organizationId, userId, reason)}
    />
  );
}
