"use client";

import { useState, useTransition } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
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
          className={`flex items-center justify-between gap-4 rounded-xl px-4 py-3 text-sm font-medium ${
            message.type === "success"
              ? "bg-emerald-50 text-emerald-800"
              : "bg-rose-50 text-rose-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {message.type === "success" ? (
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
          <button
            onClick={() => setMessage(null)}
            className="text-[11px] font-semibold uppercase opacity-70 hover:opacity-100"
          >
            Close
          </button>
        </div>
      )}

      <Card id="invites" className="border-slate-200/80 bg-white shadow-sm">
        <CardHeader className="px-6 pt-6 sm:px-8">
          <CardTitle className="text-lg font-semibold text-slate-900">
            Invite a member
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 px-6 pb-6 sm:px-8">
          <div className="space-y-2 rounded-xl bg-slate-50 p-4">
            <span className="text-xs uppercase font-semibold text-muted-foreground tracking-wider">
              Join link
            </span>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex-1 bg-background px-3 py-2 rounded-lg border font-mono text-xs text-foreground truncate select-all">
                {currentCode !== "NOT-SET"
                  ? `/join/${currentCode}`
                  : "No code set"}
              </div>
              <Button
                variant="default"
                size="sm"
                className="h-10 shrink-0 rounded-xl px-4 text-sm"
                onClick={handleCopyJoinLink}
                disabled={currentCode === "NOT-SET"}
              >
                {isCopiedLink ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{isCopiedLink ? "Link copied" : "Copy link"}</span>
              </Button>
            </div>
          </div>

          <form onSubmit={handleSendInvite} className="space-y-2">
            <label
              htmlFor="inviteEmail"
              className="text-sm font-medium text-slate-700"
            >
              Email address
            </label>
            <div className="flex gap-2 max-w-lg">
              <div className="relative flex-1">
                <Input
                  id="inviteEmail"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="h-11 rounded-xl border-slate-200 pl-3 text-sm"
                  required
                />
              </div>
              <Button
                type="submit"
                size="sm"
                className="h-11 rounded-xl px-4 text-sm"
                disabled={isPending}
              >
                {isPending ? "Sending..." : "Send invite"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200/80 bg-white shadow-sm">
        <CardHeader className="px-6 pt-6 sm:px-8">
          <CardTitle className="text-lg font-semibold text-slate-900">
            Member approvals
          </CardTitle>
        </CardHeader>
        <CardContent className="px-6 pb-6 sm:px-8">
          <div className="flex items-start justify-between gap-4 rounded-xl bg-slate-50 p-4">
            <div className="space-y-1">
              <div className="font-semibold text-sm text-foreground flex items-center gap-2">
                <span>Require approval to join</span>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                    requireApproval
                      ? "bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-500/30"
                      : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                  }`}
                >
                  {requireApproval ? "On" : "Auto-approved"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed max-w-xl">
                New members need approval before they can clock in.
              </p>
            </div>

            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-1">
              <input
                type="checkbox"
                checked={requireApproval}
                onChange={(e) => handleToggleApproval(e.target.checked)}
                disabled={isPending}
                aria-label="Require approval for new members"
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-muted peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary border border-border"></div>
            </label>
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-200/80 bg-white shadow-sm">
        <CardHeader className="px-6 pt-6 sm:px-8">
          <CardTitle className="text-lg font-semibold text-slate-900">
            Team code
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 px-6 pb-6 sm:px-8">
          <div className="flex flex-col justify-between gap-4 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <span className="text-xs uppercase font-medium text-muted-foreground tracking-wider">
                Team code
              </span>
              <div className="text-2xl font-mono font-bold tracking-widest text-primary">
                {currentCode === "NOT-SET" ? "Not set" : currentCode}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs h-9"
                onClick={handleCopyCode}
              >
                {isCopiedCode ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{isCopiedCode ? "Copied!" : "Copy Code"}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs h-9"
                disabled={isPending}
                onClick={handleRegenerate}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`}
                />
                <span>Regenerate</span>
              </Button>
            </div>
          </div>

          <form onSubmit={handleUpdateCode} className="space-y-3 pt-1">
            <div className="space-y-1">
              <label
                htmlFor="customTeamCode"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Customize Team Code
              </label>
              <p className="text-xs text-muted-foreground">
                Use 4–20 letters or numbers.
              </p>
            </div>
            <div className="flex gap-2 max-w-md">
              <Input
                id="customTeamCode"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value.toUpperCase())}
                placeholder="TRACK-XXXXXXXX"
                className="font-mono uppercase tracking-wider h-10 text-xs"
                required
                minLength={8}
                maxLength={20}
              />
              <Button
                type="submit"
                size="sm"
                className="h-10 text-xs"
                disabled={isPending || inputCode === currentCode}
              >
                {isPending ? "Saving..." : "Save Code"}
              </Button>
            </div>
          </form>
        </CardContent>
        <CardFooter className="border-t-0 bg-white px-6 pb-6 pt-0 text-sm text-slate-500 sm:px-8">
          Updating this code also updates the join link.
        </CardFooter>
      </Card>
    </div>
  );
}
