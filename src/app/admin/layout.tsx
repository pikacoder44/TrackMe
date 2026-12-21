import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { AppShell } from "@/components/dashboard/app-shell";
import { SignOutButton } from "@/components/dashboard/sign-out-button";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { role } = await resolveUserSystemRole(supabase, user);
  if (role !== "super_admin") {
    redirect("/dashboard");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, email")
    .eq("id", user.id)
    .maybeSingle();

  return (
    <AppShell
      groups={[{ title: "Workspace", items: [{ href: "/admin", label: "Overview", icon: "overview" }] }]}
      userName={profile?.full_name || "Admin"}
      roleLabel="Super Admin"
      workspaceName="Workspace"
      signOut={<SignOutButton />}
    >
      {children}
    </AppShell>
  );
}
