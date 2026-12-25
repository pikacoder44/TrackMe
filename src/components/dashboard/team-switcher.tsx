"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FIELD_CLASS } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { WORKSPACE_COOKIE } from "@/lib/manager-work-constants";

interface TeamSwitcherProps {
  teams: { id: string; name: string }[];
  selectedId: string;
}

/** Lets a manager of several teams choose which one every page shows. */
export function TeamSwitcher({ teams, selectedId }: TeamSwitcherProps) {
  const router = useRouter();
  const [chosen, setChosen] = useState(selectedId);
  const [isPending, startTransition] = useTransition();
  if (teams.length < 2) return null;

  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      <span className="hidden sm:inline">Team</span>
      <span className="relative inline-flex">
      <select
        value={isPending ? chosen : selectedId}
        aria-busy={isPending || undefined}
        onChange={(event) => {
          // Only a hint: the server ignores any team this manager does not manage.
          document.cookie = `${WORKSPACE_COOKIE}=${event.target.value}; path=/; max-age=31536000; samesite=lax`;
          setChosen(event.target.value);
          startTransition(() => router.refresh());
        }}
        className={cn(FIELD_CLASS, "w-auto max-w-28 px-2 sm:max-w-40")}
      >
        {teams.map((team) => (
          <option key={team.id} value={team.id}>
            {team.name}
          </option>
        ))}
      </select>
      {isPending && (
        <span role="status" className="pointer-events-none absolute inset-y-0 right-1.5 flex items-center bg-card pl-1">
          <Spinner />
          <span className="sr-only">Loading team</span>
        </span>
      )}
      </span>
    </label>
  );
}
