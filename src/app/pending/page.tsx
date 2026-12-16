import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { logout } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";

export default async function PendingPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { approvalStatus } = await resolveUserSystemRole(supabase, user);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-sm">
        <span className="text-sm font-semibold text-slate-500">TrackMe</span>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {approvalStatus === "rejected"
            ? "Request declined"
            : "Awaiting approval"}
        </h1>
        <p className="text-sm leading-6 text-slate-600">
          {approvalStatus === "rejected"
            ? "Your request was not approved. Contact your team administrator for help."
            : "An admin will review your request and assign you to a team."}
        </p>
        <form action={logout}>
          <Button
            variant="outline"
            size="sm"
            type="submit"
            className="h-11 w-full rounded-xl border-slate-200 text-sm"
          >
            Sign out
          </Button>
        </form>
      </div>
    </div>
  );
}
