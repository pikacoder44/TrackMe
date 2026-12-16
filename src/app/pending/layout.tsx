import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";

export default async function PendingLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { role, approvalStatus } = await resolveUserSystemRole(supabase, user);
  if (role !== "manager") redirect(role === "super_admin" ? "/admin" : "/member");
  if (approvalStatus === "approved") redirect("/manager");

  return <>{children}</>;
}
