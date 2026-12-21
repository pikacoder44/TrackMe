import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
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

  const { data: membership } = await supabase
    .from("organization_members")
    .select(
      "role, approval_status, organization:organizations(id, name, team_code, require_approval)",
    )
    .eq("user_id", user.id)
    .eq("role", "manager")
    .eq("approval_status", "approved")
    .order("created_at")
    .limit(1)
    .maybeSingle();

  const role = membership?.role;
  const isManager =
    role === "manager" && membership?.approval_status === "approved";
  const org = membership?.organization as unknown as OrgWithDetails | null;

  if (!isManager || !org) {
    return (
      <div className="max-w-3xl space-y-6">
        <PageHeader
          title="Team Settings"
          breadcrumbs={[{ label: "Team overview", href: "/manager" }, { label: "Team settings" }]}
        />
        <Card className="border-destructive/20 bg-destructive/5">
          <CardHeader>
            <CardTitle className="text-destructive text-base">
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

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Team Settings"
        description={`Manage how people join ${org.name}.`}
        breadcrumbs={[{ label: "Team overview", href: "/manager" }, { label: "Team settings" }]}
      />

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
  );
}
