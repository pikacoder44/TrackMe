import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { InvitationsPanel } from "@/components/dashboard/invitations-panel";
import { AppShell } from "@/components/dashboard/app-shell";
import { SignOutButton } from "@/components/dashboard/sign-out-button";

export default async function MemberLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.isPendingSignup) redirect("/pending");
  if (roleData.role !== "member")
    redirect(
      roleData.role === "super_admin"
        ? "/admin"
        : roleData.approvalStatus === "approved"
          ? "/manager"
          : "/pending",
    );

  const [profileResult, membershipResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, email")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("organization_members")
      .select("organization:organizations(id, name)")
      .eq("user_id", user.id)
      .eq("role", "member")
      .eq("organization_id", roleData.organizationId ?? "00000000-0000-0000-0000-000000000000")
      .maybeSingle(),
  ]);

  const organization = membershipResult.data?.organization as {
    name?: string;
  } | null;

  return (
    <AppShell
      groups={[
        {
          title: "Work",
          items: [
            { href: "/member", label: "My shift", icon: "shift" },
            { href: "/member/history", label: "Work history", icon: "history" },
          ],
        },
        {
          title: "Tools",
          items: [{ href: "/extension", label: "Extension", icon: "extension" }],
        },
      ]}
      workspaceName={organization?.name ?? "No team yet"}
      userName={
        profileResult.data?.full_name || user.email?.split("@")[0] || "Member"
      }
      roleLabel="Member"
      signOut={<SignOutButton />}
    >
      <InvitationsPanel />
      {children}
    </AppShell>
  );
}
