import { BrandLogo } from "@/components/ui/brand-mark";
import { AuthSplit } from "@/components/ui/auth-aside";
import Link from "next/link";
import { LinkLabel } from "@/components/ui/pending";
import { getRequestRole, getRequestSession } from "@/lib/request-session";
import { InvitationsPanel } from "@/components/dashboard/invitations-panel";
import { SignOutFormButton } from "@/components/dashboard/sign-out-button";

export default async function PendingPage() {
  const { supabase, user } = await getRequestSession();
  if (!user) return null;

  const roleData = await getRequestRole();
  if (!roleData) return null;
  const { role, approvalStatus, isPendingSignup } = roleData;
  if (role !== "manager" && role !== "member") return null;

  let isWaitingForTeam = false;
  if (role === "manager" && approvalStatus === "approved") {
    const { data: assignment } = await supabase
      .from("organization_members")
      .select("id")
      .eq("user_id", user.id)
      .eq("role", "manager")
      .eq("approval_status", "approved")
      .limit(1)
      .maybeSingle();
    isWaitingForTeam = !assignment;
  }

  return (
    <AuthSplit title="Almost there" aside="An admin or manager reviews every new account before it can start tracking.">
      <div className="w-full max-w-md">
        {role === "member" && <InvitationsPanel />}
      </div>
      <div className="w-full max-w-md space-y-5 rounded-lg border border-slate-200 bg-card p-8 text-center  ">
        <div className="flex justify-center">
          <BrandLogo />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 ">
          {isPendingSignup
            ? "Account pending review"
            : approvalStatus === "rejected"
              ? "Request declined"
              : isWaitingForTeam
                ? "Waiting for your team"
                : "Awaiting approval"}
        </h1>
        <p className="text-sm leading-6 text-slate-600 ">
          {isPendingSignup
            ? "Your account is pending review. You will be able to continue once it has been approved."
            : approvalStatus === "rejected"
              ? "Your request was not approved. Contact your team administrator for help."
              : role === "member"
                ? "Your team manager needs to approve your account before you can start a shift."
                : "Your account is pending approval and team assignment by an administrator"}
        </p>
        <p className="text-xs text-slate-500">
          Signed in as {user.email} ({role === "manager" ? "Manager" : "Employee"})
        </p>
        <Link
          href="/dashboard"
          className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <LinkLabel>Check again</LinkLabel>
        </Link>
        <SignOutFormButton />
      </div>
    </AuthSplit>
  );
}
