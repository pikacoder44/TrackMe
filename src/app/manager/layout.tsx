import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { AppShell } from "@/components/dashboard/app-shell";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import Link from "next/link";
import { getSelectedWorkspace } from "@/lib/manager-work";
import { TeamSwitcher } from "@/components/dashboard/team-switcher";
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

  const [profileResult, { workspaces, selected }] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, email")
      .eq("id", user.id)
      .maybeSingle(),
    getSelectedWorkspace(supabase, user.id),
  ]);

  if (!selected) redirect("/pending");

  return (
    <AppShell
      groups={[
        {
          title: "Team",
          items: [
            { href: "/manager", label: "Overview", icon: "overview", also: ["/manager/members/"] },
            { href: "/manager/members", label: "Work approvals", icon: "approvals", exact: true },
            { href: "/manager/analytics", label: "Activity & reports", icon: "activity" },
          ],
        },
        {
          title: "Manage",
          items: [{ href: "/manager/settings", label: "Team settings", icon: "settings" }],
        },
      ]}
      workspaceName={selected.name}
      userName={
        profileResult.data?.full_name ||
        user.email?.split("@")[0] ||
        "Manager"
      }
      roleLabel="Manager"
      signOut={<SignOutButton />}
      topAction={
        <div className="flex items-center gap-3">
        <TeamSwitcher teams={workspaces} selectedId={selected.id} />
        <Link
          href="/manager/settings#invites"
          aria-label="Invite member"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
        >
          <UserPlus aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Invite member</span>
        </Link>
        </div>
      }
    >
      {children}
    </AppShell>
  );
}
