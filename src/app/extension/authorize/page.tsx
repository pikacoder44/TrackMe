import Link from "next/link";
import { BrandLogo } from "@/components/ui/brand-mark";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/pending";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { decideTracking } from "@/lib/tracking-access";
import { parseAuthorizeParams } from "@/lib/extension-oauth";
import { ActivityDisclosure } from "@/components/install/activity-disclosure";
import { decideExtensionConnection } from "./actions";

export const metadata = { title: "Connect the extension" };

type SearchParams = Record<string, string | string[] | undefined>;

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-md rounded-lg border-slate-200 bg-card">
        <CardHeader className="space-y-2 px-6 pt-8 sm:px-8">
          <BrandLogo markClassName="size-7" />
        </CardHeader>
        <CardContent className="space-y-5 px-6 pb-8 sm:px-8">{children}</CardContent>
      </Card>
    </div>
  );
}

export default async function AuthorizeExtensionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const first = (name: string) => {
    const value = query[name];
    return typeof value === "string" ? value : Array.isArray(value) ? value[0] : null;
  };
  const params = parseAuthorizeParams(first);

  if (!params) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-slate-900">This link can&apos;t be used</h1>
        <p className="text-sm text-slate-600">Open the TrackMe extension and select Connect to TrackMe again.</p>
      </Shell>
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const here = `/extension/authorize?${new URLSearchParams({
      response_type: "code",
      code_challenge_method: "S256",
      redirect_uri: params.redirectUri,
      state: params.state,
      code_challenge: params.codeChallenge,
    })}`;
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-slate-900">Connect the extension</h1>
        <p className="text-sm text-slate-600">Sign in to your TrackMe account to continue.</p>
        <Link
          href={`/login?next=${encodeURIComponent(here)}`}
          className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Sign in
        </Link>
      </Shell>
    );
  }

  const roleData = await resolveUserSystemRole(supabase, user);
  const decision = decideTracking(roleData);
  const note =
    decision.status === "pending"
      ? "Your account is waiting for approval. The extension will connect, but tracking starts only after you are approved."
      : decision.status === "rejected"
        ? "Your account was not approved, so tracking will stay off."
        : decision.status === "no_team"
          ? "You are not on a team yet, so tracking will stay off until you join one."
          : decision.status === "not_allowed"
            ? "This account type does not track work, so tracking will stay off."
            : null;

  return (
    <Shell>
      <h1 className="text-xl font-semibold text-slate-900">Connect the extension?</h1>
      <p className="text-sm text-slate-600">
        The TrackMe extension in your browser wants to connect to <strong>{user.email}</strong>.
      </p>
      <ActivityDisclosure />
      {note && <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{note}</p>}
      <form action={decideExtensionConnection} className="flex gap-3">
        <input type="hidden" name="redirect_uri" value={params.redirectUri} />
        <input type="hidden" name="state" value={params.state} />
        <input type="hidden" name="code_challenge" value={params.codeChallenge} />
        <input type="hidden" name="code_challenge_method" value="S256" />
        <input type="hidden" name="response_type" value="code" />
        <SubmitButton name="decision" value="allow" className="flex-1" pendingLabel="Connecting...">
          Agree and connect
        </SubmitButton>
        <SubmitButton name="decision" value="deny" variant="outline" className="flex-1" pendingLabel="Cancelling...">
          Cancel
        </SubmitButton>
      </form>
    </Shell>
  );
}
