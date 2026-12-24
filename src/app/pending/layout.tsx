import { redirect } from "next/navigation";
import { getRequestRole, getRequestSession } from "@/lib/request-session";

export default async function PendingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { supabase, user } = await getRequestSession();
  if (!user) redirect("/login");

  const roleData = await getRequestRole();
  if (!roleData) redirect("/login");
  const { role, approvalStatus, isPendingSignup } = roleData;
  if (role === "super_admin") redirect("/admin");
  if (role === "member") {
    if (!isPendingSignup && approvalStatus === "approved") redirect("/member");
    return <>{children}</>;
  }
  if (role !== "manager") redirect("/login");
  if (!isPendingSignup && approvalStatus === "approved") {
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
