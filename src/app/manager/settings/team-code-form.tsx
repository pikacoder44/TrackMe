"use client";

import { useState, useTransition } from "react";
import { Panel } from "@/components/ui/panel";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SettingRow } from "@/components/dashboard/setting-row";
import { useFeedback } from "@/components/ui/feedback";
import { Spinner } from "@/components/ui/spinner";
import { actionFailureMessage } from "@/lib/action-error";
import { RefreshCw, Copy, Check } from "lucide-react";
import {
  updateTeamCode,
  regenerateTeamCode,
  toggleManagerApprovalAction,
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
  const [requireApproval, setRequireApproval] = useState<boolean>(
    initialRequireApproval,
  );

  const feedback = useFeedback();
  const setMessage = (
    next: { text: string; type: "success" | "error" } | null,
  ) => {
    if (!next) return;
    if (next.type === "success") feedback.success(next.text);
    else feedback.error({ message: next.text });
  };
  const [isPending, startTransition] = useTransition();
  const [isToggling, startToggle] = useTransition();

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(currentCode);
      setIsCopiedCode(true);
      setTimeout(() => setIsCopiedCode(false), 2000);
    } catch {
      // Ignored
    }
  };

  const handleUpdateCode = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setMessage(null);
    const formData = new FormData();
    formData.append("organizationId", organizationId);
    formData.append("teamCode", inputCode);

    startTransition(async () => {
      let res: Awaited<ReturnType<typeof updateTeamCode>>;
      try {
        res = await updateTeamCode(formData);
      } catch (err) {
        setMessage({ text: actionFailureMessage(err), type: "error" });
        return;
      }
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
    feedback.confirm({
      title: "Create a new team code?",
      description: "The current code and join link stop working. People already in your team are not affected.",
      confirmLabel: "Create new code",
      tone: "danger",
      successMessage: "New team code created.",
      errorMessage: "The team code was not changed. Please try again.",
      onConfirm: async () => {
        const res = await regenerateTeamCode(organizationId);
        if (res?.error || !res?.teamCode) return { error: "failed" };
        setCurrentCode(res.teamCode);
        setInputCode(res.teamCode);
      },
    });
  };

  const handleToggleApproval = (newVal: boolean) => {
    setRequireApproval(newVal);
    startToggle(async () => {
      let res: Awaited<ReturnType<typeof toggleManagerApprovalAction>>;
      try {
        res = await toggleManagerApprovalAction(organizationId, newVal);
      } catch (err) {
        setRequireApproval(!newVal);
        setMessage({ text: actionFailureMessage(err), type: "error" });
        return;
      }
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

  return (
    <div className="space-y-6">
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
              disabled={isToggling}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="relative h-6 w-11 rounded-full border border-slate-300 bg-slate-200 transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-4.5 after:rounded-full after:bg-white after: after:transition-transform after:content-[''] peer-checked:border-primary peer-checked:bg-primary peer-checked:after:translate-x-5 peer-checked:after:bg-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background peer-disabled:opacity-50"
            />
            <span className="text-sm text-slate-700">
              {requireApproval ? "On" : "Off"}
            </span>
            {isToggling && (
              <span role="status" className="text-slate-500">
                <Spinner />
                <span className="sr-only">Saving</span>
              </span>
            )}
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
                <RefreshCw aria-hidden="true" />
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
            <Button type="submit" loading={isPending} disabled={inputCode === currentCode}>
              {isPending ? "Saving…" : "Save code"}
            </Button>
          </form>
        </SettingRow>
      </Panel>
    </div>
  );
}
