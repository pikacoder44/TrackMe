import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { getSelectedWorkspace } from "@/lib/manager-work";
import { PageHeader } from "@/components/ui/page-header";
import { TeamCodeForm } from "./team-code-form";
import { SentInvitations, type SentInvitation } from "./sent-invitations";

interface OrgWithDetails {
  id: string;
  name: string;
  team_code: string | null;
  require_approval: boolean;
}

export default async function SettingsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { selected } = await getSelectedWorkspace(supabase, user.id);
  const { data: membership } = selected
    ? await supabase
        .from("organization_members")
        .select(
          "role, approval_status, organization:organizations(id, name, team_code, require_approval)",
        )
        .eq("user_id", user.id)
        .eq("organization_id", selected.id)
        .eq("role", "manager")
        .eq("approval_status", "approved")
        .maybeSingle()
    : { data: null };

  const role = membership?.role;
  const isManager =
    role === "manager" && membership?.approval_status === "approved";
  const org = membership?.organization as unknown as OrgWithDetails | null;

  if (!isManager || !org) {
    return (
      <div className="max-w-3xl space-y-6">
        <PageHeader
          title="Team settings"
          breadcrumbs={[{ label: "Team overview", href: "/manager" }, { label: "Team settings" }]}
        />
        <Card className="border-destructive/20 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive-ink text-base">
              Access Restricted
            </CardTitle>
            <CardDescription>
              Only approved team managers can change these settings.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const { data: sent } = await supabase.rpc("list_org_invitations", {
    p_org: org.id,
  });

  const sections = [
    { href: "#invites", label: "Invite members" },
    { href: "#joining", label: "Joining" },
    { href: "#team-code", label: "Team code" },
    { href: "#sent", label: "Invitations" },
  ];

  return (
    <div className="grid gap-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
      <nav aria-label="Settings sections" className="lg:sticky lg:top-24 lg:self-start">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Team settings</h1>
        <p className="mt-1 text-sm text-slate-500">How people join {org.name}</p>
        <ul className="mt-5 flex gap-1 overflow-x-auto lg:flex-col">
          {sections.map((section) => (
            <li key={section.href} className="shrink-0">
              <a
                href={section.href}
                className="block rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 max-w-3xl space-y-6">
        <TeamCodeForm
          organizationId={org.id}
          initialTeamCode={org.team_code}
          initialRequireApproval={org.require_approval ?? true}
        />

        <SentInvitations
          organizationId={org.id}
          invitations={Array.isArray(sent) ? (sent as SentInvitation[]) : []}
        />
      </div>
    </div>
  );
}
