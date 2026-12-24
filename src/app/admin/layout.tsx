import { redirect } from "next/navigation";
import { getRequestRole, getRequestSession } from "@/lib/request-session";
import { AppShell } from "@/components/dashboard/app-shell";
import { SignOutButton } from "@/components/dashboard/sign-out-button";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { supabase, user } = await getRequestSession();

  if (!user) {
    redirect("/login");
  }

  const [roleData, { data: profile }] = await Promise.all([
    getRequestRole(),
    supabase.from("profiles").select("full_name, email").eq("id", user.id).maybeSingle(),
  ]);
  if (roleData?.role !== "super_admin") {
    redirect("/dashboard");
  }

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
