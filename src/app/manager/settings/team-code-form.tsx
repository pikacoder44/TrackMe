"use client";

import { useState, useTransition } from "react";
import { Panel } from "@/components/ui/panel";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { RefreshCw, Copy, Check, ShieldCheck, AlertCircle } from "lucide-react";
import {
  updateTeamCode,
  regenerateTeamCode,
  toggleManagerApprovalAction,
  sendEmployeeInviteAction,
} from "./actions";

interface TeamCodeFormProps {
  organizationId: string;
  initialTeamCode: string | null;
  initialRequireApproval?: boolean;
}

export function TeamCodeForm({
  organizationId,
  initialTeamCode,
  initialRequireApproval = true,
}: TeamCodeFormProps) {
  const [currentCode, setCurrentCode] = useState<string>(
    initialTeamCode || "NOT-SET",
  );
  const [inputCode, setInputCode] = useState<string>(initialTeamCode || "");
  const [isCopiedCode, setIsCopiedCode] = useState<boolean>(false);
  const [isCopiedLink, setIsCopiedLink] = useState<boolean>(false);
  const [requireApproval, setRequireApproval] = useState<boolean>(
    initialRequireApproval,
  );
  const [inviteEmail, setInviteEmail] = useState<string>("");

  const [message, setMessage] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(currentCode);
      setIsCopiedCode(true);
      setTimeout(() => setIsCopiedCode(false), 2000);
    } catch {
      // Ignored
    }
  };

  const handleCopyJoinLink = async () => {
    if (typeof window === "undefined" || currentCode === "NOT-SET") return;
    try {
      const fullJoinUrl = `${window.location.origin}/join/${currentCode}`;
      await navigator.clipboard.writeText(fullJoinUrl);
      setIsCopiedLink(true);
      setTimeout(() => setIsCopiedLink(false), 2500);
    } catch {
      // Ignored
    }
  };

  const handleUpdateCode = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setMessage(null);
    const formData = new FormData();
    formData.append("organizationId", organizationId);
    formData.append("teamCode", inputCode);

    startTransition(async () => {
      const res = await updateTeamCode(formData);
      if (res?.error) {
        setMessage({
          text: "Could not save the team code. Please try again.",
          type: "error",
        });
      } else if (res?.teamCode) {
        setCurrentCode(res.teamCode);
        setMessage({ text: "Team code saved.", type: "success" });
      }
    });
  };

  const handleRegenerate = () => {
    setMessage(null);
    startTransition(async () => {
      const res = await regenerateTeamCode(organizationId);
      if (res?.error) {
        setMessage({
          text: "Could not create a new team code. Please try again.",
          type: "error",
        });
      } else if (res?.teamCode) {
        setCurrentCode(res.teamCode);
        setInputCode(res.teamCode);
        setMessage({ text: "New team code created.", type: "success" });
      }
    });
  };

  const handleToggleApproval = (newVal: boolean) => {
    setRequireApproval(newVal);
    startTransition(async () => {
      const res = await toggleManagerApprovalAction(organizationId, newVal);
      if (res?.error) {
        setRequireApproval(!newVal);
        setMessage({
          text: "Could not update approval settings. Please try again.",
          type: "error",
        });
      } else {
        setMessage({
          text: newVal
            ? "New members will need approval before they can join."
            : "New members can join without approval.",
          type: "success",
        });
      }
    });
  };

  const handleSendInvite = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!inviteEmail) return;
    setMessage(null);

    startTransition(async () => {
      const res = await sendEmployeeInviteAction(organizationId, inviteEmail);
      if (res?.error) {
        setMessage({
          text: res.error.length < 90 ? res.error : "Could not send the invite. Please try again.",
          type: "error",
        });
      } else {
        setMessage({ text: "Invite sent.", type: "success" });
        setInviteEmail("");
      }
    });
  };

  return (
    <div className="space-y-6">
      {message && (
        <div
          role="status"
          className={`flex items-center justify-between gap-4 rounded-lg border px-4 py-3 text-sm ${
            message.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {message.type === "success" ? (
              <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
            ) : (
              <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="rounded px-1 text-xs font-medium underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <Panel id="invites" title="Invite members" flush>
        <SettingRow title="Join link" hint="Anyone with the link can ask to join.">
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 select-all truncate rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
              {currentCode !== "NOT-SET" ? `/join/${currentCode}` : "No code set"}
            </div>
            <Button
              variant="outline"
              onClick={handleCopyJoinLink}
              disabled={currentCode === "NOT-SET"}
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
            />
            <Button type="submit" disabled={isPending}>
              {isPending ? "Sending…" : "Send invite"}
            </Button>
          </form>
        </SettingRow>
      </Panel>

      <Panel id="joining" title="Joining" flush>
        <SettingRow
          title="Approve new members"
          hint="New members need your approval before they can clock in."
        >
          <label className="relative inline-flex cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={requireApproval}
              onChange={(e) => handleToggleApproval(e.target.checked)}
              disabled={isPending}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="relative h-6 w-11 rounded-full border border-slate-300 bg-slate-200 transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-4.5 after:rounded-full after:bg-white after: after:transition-transform after:content-[''] peer-checked:border-primary peer-checked:bg-primary peer-checked:after:translate-x-5 peer-checked:after:bg-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background peer-disabled:opacity-50"
            />
            <span className="text-sm text-slate-700">
              {requireApproval ? "On" : "Off"}
            </span>
          </label>
        </SettingRow>
      </Panel>

      <Panel id="team-code" title="Team code" flush>
        <SettingRow title="Current code" hint="Members enter this to join.">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-xl font-medium tracking-widest text-slate-900">
              {currentCode === "NOT-SET" ? "Not set" : currentCode}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleCopyCode}>
                {isCopiedCode ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {isCopiedCode ? "Copied" : "Copy code"}
              </Button>
              <Button variant="outline" size="sm" disabled={isPending} onClick={handleRegenerate}>
                <RefreshCw
                  aria-hidden="true"
                  className={isPending ? "animate-spin" : undefined}
                />
                Regenerate
              </Button>
            </div>
          </div>
        </SettingRow>
        <SettingRow
          title="Custom code"
          hint="Use 8–20 letters or numbers. The join link updates with it."
        >
          <form onSubmit={handleUpdateCode} className="flex max-w-md gap-2">
            <Input
              id="customTeamCode"
              aria-label="Custom team code"
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value.toUpperCase())}
              placeholder="TRACK-XXXXXXXX"
              className="font-mono text-sm uppercase"
              required
              minLength={8}
              maxLength={20}
            />
            <Button type="submit" disabled={isPending || inputCode === currentCode}>
              {isPending ? "Saving…" : "Save code"}
            </Button>
          </form>
        </SettingRow>
      </Panel>
    </div>
  );
}

/** One setting: what it is on the left, its control on the right. */
function SettingRow({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-3 border-b border-slate-200 px-4 py-4 last:border-b-0 sm:px-5 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-8">
      <div>
        <p className="text-sm font-medium text-slate-900">{title}</p>
        {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
