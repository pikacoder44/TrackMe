"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { RATE_LIMITS, rateKey, withinRateLimits } from "@/lib/rate-limit";
import {
  AUTH_CODE_TTL_MS,
  generateAuthCode,
  hashAuthCode,
  parseAuthorizeParams,
  redirectWithResult,
} from "@/lib/extension-oauth";

/**
 * The person pressed Allow or Cancel on the consent page. Everything is checked again
 * here: the form fields are not trusted, the signed-in person comes from the session
 * cookie, and the redirect address must be on the server's list.
 */
export async function decideExtensionConnection(formData: FormData) {
  const params = parseAuthorizeParams((name) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : null;
  });
  if (!params) redirect("/extension/authorize?error=invalid");

  if (formData.get("decision") !== "allow") {
    redirect(redirectWithResult(params.redirectUri, { error: "access_denied", state: params.state }));
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const admin = createAdminClient();
  const limit = await withinRateLimits(admin, [
    { key: rateKey("ext-authorize:user", user.id), ...RATE_LIMITS.extensionAuthorizePerUser },
  ]);
  if (!admin || !limit.allowed) {
    redirect(redirectWithResult(params.redirectUri, { error: "temporarily_unavailable", state: params.state }));
  }

  const code = generateAuthCode();
  const { error } = await admin.from("extension_pairing_codes").insert({
    user_id: user.id,
    code_hash: hashAuthCode(code, params.codeChallenge, params.redirectUri),
    expires_at: new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString(),
  });
  if (error) {
    redirect(redirectWithResult(params.redirectUri, { error: "server_error", state: params.state }));
  }

  redirect(redirectWithResult(params.redirectUri, { code, state: params.state }));
}
