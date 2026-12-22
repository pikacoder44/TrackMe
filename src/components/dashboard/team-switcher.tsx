"use client";

import { useRouter } from "next/navigation";
import { WORKSPACE_COOKIE } from "@/lib/manager-work-constants";

interface TeamSwitcherProps {
  teams: { id: string; name: string }[];
  selectedId: string;
}

/** Lets a manager of several teams choose which one every page shows. */
export function TeamSwitcher({ teams, selectedId }: TeamSwitcherProps) {
  const router = useRouter();
  if (teams.length < 2) return null;

  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      <span className="hidden sm:inline">Team</span>
      <select
        value={selectedId}
        onChange={(event) => {
          // Only a hint: the server ignores any team this manager does not manage.
          document.cookie = `${WORKSPACE_COOKIE}=${event.target.value}; path=/; max-age=31536000; samesite=lax`;
          router.refresh();
        }}
        className="h-9 max-w-40 rounded-lg border border-slate-300 bg-card px-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        {teams.map((team) => (
          <option key={team.id} value={team.id}>
            {team.name}
          </option>
        ))}
      </select>
    </label>
  );
}
