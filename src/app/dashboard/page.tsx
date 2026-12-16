import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";

export default async function DashboardRedirectPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { role, approvalStatus } = await resolveUserSystemRole(supabase, user);

  if (role === "super_admin") redirect("/admin");
  if (role === "manager") {
    redirect(approvalStatus === "approved" ? "/manager" : "/pending");
  }
  redirect("/member");
}
