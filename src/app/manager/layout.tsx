import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { AppShell } from "@/components/dashboard/app-shell";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import Link from "next/link";
import { UserPlus } from "lucide-react";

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
    <AppShell
      groups={[
        {
          title: "Team",
          items: [
            { href: "/manager", label: "Overview", icon: "overview", also: ["/manager/members/"] },
            { href: "/manager/members", label: "Approvals", icon: "approvals", exact: true },
            { href: "/manager/analytics", label: "Activity", icon: "activity" },
          ],
        },
        {
          title: "Manage",
          items: [{ href: "/manager/settings", label: "Team settings", icon: "settings" }],
        },
      ]}
      workspaceName={organization?.name ?? "No team yet"}
      userName={
        profileResult.data?.full_name ||
        user.email?.split("@")[0] ||
        "Manager"
      }
      roleLabel="Manager"
      signOut={<SignOutButton />}
      topAction={
        <Link
          href="/manager/settings#invites"
          aria-label="Invite member"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
        >
          <UserPlus aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Invite member</span>
        </Link>
      }
    >
      {children}
    </AppShell>
  );
}
