import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { TeamCodeForm } from "./team-code-form";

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
    .maybeSingle();

  const role = membership?.role;
  const isManager =
    role === "manager" && membership?.approval_status === "approved";
  const org = membership?.organization as unknown as OrgWithDetails | null;

  if (!isManager || !org) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">
            Team Settings
          </h2>
        </div>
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

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">
          Team Settings
        </h2>
      </div>

      <TeamCodeForm
        organizationId={org.id}
        initialTeamCode={org.team_code}
        initialRequireApproval={org.require_approval ?? true}
      />
    </div>
  );
}
