import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { logout } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";

export default async function PendingPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { approvalStatus } = await resolveUserSystemRole(supabase, user);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/20 p-4">
      <div className="w-full max-w-md rounded-xl border bg-card p-8 shadow-lg space-y-4 text-center">
        <h1 className="text-xl font-bold tracking-tight">
          {approvalStatus === "rejected" ? "Account Not Approved" : "Account Pending Approval"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {approvalStatus === "rejected"
            ? "Your manager account application was not approved. Please contact your administrator."
            : "Your manager account is awaiting Super Admin verification and team assignment."}
        </p>
        <p className="text-xs text-muted-foreground">Signed in as {user.email}</p>
        <form action={logout}>
          <Button variant="outline" size="sm" type="submit" className="w-full">Sign out</Button>
        </form>
      </div>
    </div>
  );
}
