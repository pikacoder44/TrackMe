import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { logout } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";

const managerLinks = [
  ["/manager", "Team Overview"],
  ["/manager/members", "Members"],
  ["/manager/analytics", "Reports"],
  ["/manager/settings#invites", "Invite a Member"],
  ["/manager/settings", "Settings"],
] as const;

export default async function ManagerLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const roleData = await resolveUserSystemRole(supabase, user);
  if (roleData.role !== "manager") redirect(roleData.role === "super_admin" ? "/admin" : "/member");
  if (roleData.approvalStatus !== "approved") redirect("/pending");

  const [profileResult, membershipResult] = await Promise.all([
    supabase.from("profiles").select("full_name, email").eq("id", user.id).maybeSingle(),
    supabase
      .from("organization_members")
      .select("organization:organizations(id, name)")
      .eq("user_id", user.id)
      .eq("role", "manager")
      .eq("approval_status", "approved")
      .maybeSingle(),
  ]);

  const organization = membershipResult.data?.organization as { name?: string } | null;

  return (
    <div className="flex min-h-screen bg-muted/20">
      <aside className="w-64 border-r bg-background flex flex-col justify-between p-4">
        <div className="space-y-6">
          <div className="flex items-center gap-2 px-2 py-1">
            <div className="h-7 w-7 rounded-lg bg-primary text-primary-foreground flex items-center justify-center font-bold text-sm">T</div>
            <span className="font-semibold text-lg tracking-tight">TrackMe</span>
          </div>
          <div className="p-3 bg-muted/50 rounded-lg space-y-1">
            <p className="text-xs text-muted-foreground uppercase font-medium tracking-wider">Team</p>
            <p className="font-medium text-sm truncate">{organization?.name ?? "No team yet"}</p>
          </div>
          <nav className="space-y-1 text-sm font-medium">
            {managerLinks.map(([href, label]) => (
              <Link key={href} href={href} className="flex px-3 py-2 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                {label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="border-t pt-4 space-y-3">
          <div className="px-2">
            <p className="text-sm font-medium truncate">{profileResult.data?.full_name || user.email?.split("@")[0]}</p>
            <p className="text-xs text-muted-foreground truncate">{user.email}</p>
          </div>
          <form action={logout}><Button variant="outline" size="sm" type="submit" className="w-full">Sign out</Button></form>
        </div>
      </aside>
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b bg-background px-6 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">Team Manager</span>
          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-muted text-foreground border border-border/60">{user.email}</span>
        </header>
        <main className="flex-1 p-6 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
