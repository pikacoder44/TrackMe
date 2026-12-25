"use client";

import { useState, useTransition } from "react";
import { Check, Copy } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useFeedback } from "@/components/ui/feedback";
import { SettingRow } from "@/components/dashboard/setting-row";
import { sendEmployeeInviteAction } from "@/app/manager/settings/actions";
import { actionFailureMessage } from "@/lib/action-error";

export function InvitePanel({
  organizationId,
  teamCode,
}: {
  organizationId: string;
  teamCode: string | null;
}) {
  const [isCopiedLink, setIsCopiedLink] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const feedback = useFeedback();
  const [isPending, startTransition] = useTransition();

  const handleCopyJoinLink = async () => {
    if (!teamCode) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/join/${teamCode}`);
      setIsCopiedLink(true);
      setTimeout(() => setIsCopiedLink(false), 2500);
    } catch {
      // Clipboard blocked: the link stays selectable.
    }
  };

  const handleSendInvite = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!inviteEmail || isPending) return;
    setInviteError(null);

    startTransition(async () => {
      let res: Awaited<ReturnType<typeof sendEmployeeInviteAction>>;
      try {
        res = await sendEmployeeInviteAction(organizationId, inviteEmail);
      } catch (err) {
        setInviteError(actionFailureMessage(err));
        return;
      }
      if (res?.error) {
        setInviteError(res.error.length < 90 ? res.error : "Could not send the invite. Please try again.");
      } else {
        feedback.success("Invite sent.");
        setInviteEmail("");
      }
    });
  };

  return (
    <Panel id="invites" title="Invite members" flush>
      <SettingRow title="Join link" hint="Anyone with the link can ask to join.">
        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 select-all truncate rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
            {teamCode ? `/join/${teamCode}` : "No code set"}
          </div>
          <Button
            variant="outline"
            onClick={handleCopyJoinLink}
            disabled={!teamCode}
          >
            {isCopiedLink ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {isCopiedLink ? "Link copied" : "Copy link"}
          </Button>
        </div>
      </SettingRow>
      <SettingRow title="Invite by email" hint="They get a link to accept.">
        <form onSubmit={handleSendInvite} className="flex max-w-lg gap-2">
          <Input
            id="inviteEmail"
            type="email"
            aria-label="Email address"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="name@company.com"
            required
            aria-invalid={inviteError ? true : undefined}
            aria-describedby={inviteError ? "inviteError" : undefined}
          />
          <Button type="submit" loading={isPending}>
            {isPending ? "Sending…" : "Send invite"}
          </Button>
        </form>
        {inviteError && (
          <p id="inviteError" role="alert" className="mt-2 text-sm text-rose-700">
            {inviteError}
          </p>
        )}
      </SettingRow>
    </Panel>
  );
}
