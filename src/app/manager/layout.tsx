import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";

export default async function ManagerLayout({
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
  if (roleData.role !== "manager")
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  if (roleData.isPendingSignup || roleData.approvalStatus !== "approved") {
    redirect("/pending");
  }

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
      .eq("role", "manager")
      .eq("approval_status", "approved")
      .limit(1)
      .maybeSingle(),
  ]);

  if (!membershipResult.data) redirect("/pending");

  const organization = membershipResult.data?.organization as {
    name?: string;
  } | null;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <DashboardHeader
        links={[
          { href: "/manager", label: "Overview" },
          { href: "/manager/members", label: "Members" },
          { href: "/manager/analytics", label: "Reports" },
        ]}
        action={{ href: "/manager/settings#invites", label: "Invite Member" }}
        teamName={organization?.name ?? "No team yet"}
        userName={
          profileResult.data?.full_name ||
          user.email?.split("@")[0] ||
          "Manager"
        }
      />
      <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
