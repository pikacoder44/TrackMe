"use client";

import { IntentLink } from "@/components/ui/intent-link";
import { useState } from "react";
import { Search, UserPlus } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { RemoveMemberButton } from "./remove-member-button";

export interface RosterMember {
  userId: string;
  name: string;
  email: string;
}

export function TeamRoster({
  organizationId,
  members,
  failed,
}: {
  organizationId: string;
  members: RosterMember[];
  failed: boolean;
}) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = members.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(wanted));

  return (
    <Panel
      id="roster"
      title="Members"
      description={`${members.length} ${members.length === 1 ? "person" : "people"}`}
      flush
      action={
        members.length > 0 && (
          <div className="relative w-36 sm:w-56">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400"
            />
            <Input
              type="search"
              aria-label="Search members"
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8"
            />
          </div>
        )
      }
    >
      {shown.length === 0 ? (
        <EmptyState
          icon={members.length ? Search : UserPlus}
          title={failed ? "Members could not be loaded" : members.length ? "No matching members" : "No team members yet"}
          description={
            failed ? "Refresh the page to try again." : members.length ? "Try a different name." : "Send an invitation or share the join link below."
          }
        />
      ) : (
        <ul className="divide-y divide-slate-100">
          {shown.map((m) => (
            <li key={m.userId} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <IntentLink
                href={`/manager/members/${m.userId}`}
                className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Avatar name={m.name} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-900 group-hover:underline">{m.name}</span>
                  <span className="block truncate text-xs text-slate-500">{m.email}</span>
                </span>
              </IntentLink>
              <RemoveMemberButton organizationId={organizationId} userId={m.userId} name={m.name} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
