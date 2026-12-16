import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";

export default async function PendingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { role, approvalStatus } = await resolveUserSystemRole(supabase, user);
  if (role !== "manager")
    redirect(role === "super_admin" ? "/admin" : "/member");
  if (approvalStatus === "approved") {
    const { data: assignment } = await supabase
      .from("organization_members")
      .select("id")
      .eq("user_id", user.id)
      .eq("role", "manager")
      .eq("approval_status", "approved")
      .limit(1)
      .maybeSingle();

    if (assignment) redirect("/manager");
  }

  return <>{children}</>;
}
