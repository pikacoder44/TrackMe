import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { InvitationsPanel } from "@/components/dashboard/invitations-panel";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";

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
    <div className="min-h-screen bg-slate-50">
      <DashboardHeader
        links={[
          { href: "/member", label: "My Shift" },
          { href: "/member/history", label: "Work History" },
        ]}
        teamName={organization?.name ?? "No team yet"}
        userName={
          profileResult.data?.full_name || user.email?.split("@")[0] || "Member"
        }
      />
      <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <InvitationsPanel />
        {children}
      </main>
    </div>
  );
}
