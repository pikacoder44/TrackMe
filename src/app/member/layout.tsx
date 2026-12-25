import { redirect } from "next/navigation";
import { getRequestRole, getRequestSession } from "@/lib/request-session";
import { ExtensionStatus } from "@/components/extension-link";
import { InvitationsPanel } from "@/components/dashboard/invitations-panel";
import { AppShell } from "@/components/dashboard/app-shell";
import { SignOutButton } from "@/components/dashboard/sign-out-button";

export default async function MemberLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { supabase, user } = await getRequestSession();
  if (!user) redirect("/login");

  const [roleData, profileResult, membershipsResult] = await Promise.all([
    getRequestRole(),
    supabase
      .from("profiles")
      .select("full_name, email")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("organization_members")
      .select("organization_id, organization:organizations(id, name)")
      .eq("user_id", user.id)
      .eq("role", "member"),
  ]);
  if (!roleData) redirect("/login");
  if (roleData.isPendingSignup) redirect("/pending");
  if (roleData.role !== "member")
    redirect(
      roleData.role === "super_admin"
        ? "/admin"
        : roleData.approvalStatus === "approved"
          ? "/manager"
          : "/pending",
    );

  const organization = membershipsResult.data?.find(
    (membership) => membership.organization_id === roleData.organizationId,
  )?.organization as { name?: string } | null | undefined;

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
      {/* Not in the Promise.all above: a shell that paints before the page is ready makes React hold the page for 300 ms. */}
      <InvitationsPanel />
      <ExtensionStatus />
      {children}
    </AppShell>
  );
}
