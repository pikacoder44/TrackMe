import { redirect } from "next/navigation";
import { getRequestRole, getRequestSession, getRequestWorkspace } from "@/lib/request-session";
import { AppShell } from "@/components/dashboard/app-shell";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { IntentLink } from "@/components/ui/intent-link";
import { TeamSwitcher } from "@/components/dashboard/team-switcher";
import { UserPlus } from "lucide-react";

export default async function ManagerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { supabase, user } = await getRequestSession();
  if (!user) redirect("/login");

  const profileQuery = supabase
    .from("profiles")
    .select("full_name, email")
    .eq("id", user.id)
    .maybeSingle();
  const [roleData, { workspaces, selected }, profileResult] = await Promise.all([
    getRequestRole(),
    getRequestWorkspace(),
    profileQuery,
  ]);
  if (!roleData) redirect("/login");
  if (roleData.role !== "manager")
    redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  if (roleData.isPendingSignup || roleData.approvalStatus !== "approved") {
    redirect("/pending");
  }

  if (!selected) redirect("/pending");

  return (
    <AppShell
      groups={[
        {
          items: [
            { href: "/manager", label: "Overview", icon: "overview" },
            { href: "/manager/members", label: "Team", icon: "team" },
            { href: "/manager/analytics", label: "Reports", icon: "activity" },
            { href: "/manager/settings", label: "Settings", icon: "settings" },
          ],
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
        <IntentLink
          href="/manager/members#invites"
          aria-label="Invite member"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <UserPlus aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Invite member</span>
        </IntentLink>
        </div>
      }
    >
      {children}
    </AppShell>
  );
}
