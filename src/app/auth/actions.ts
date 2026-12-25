"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRoleHome, resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  formatSupabaseError,
  isServiceFailure,
  SERVICE_UNAVAILABLE_MESSAGE,
} from "@/lib/supabase/error-utils";
import {
  RATE_LIMITS,
  RATE_LIMIT_MESSAGE,
  rateLimitMessage,
  ipCheck,
  rateKey,
  withinRateLimits,
} from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/extension-oauth";
import {
  isExistingUserSignup,
  normalizeUsername,
  parseRegistrationRole,
  validateRegistrationInput,
} from "@/lib/registration";

function logSupabaseError(context: string, error: unknown) {
  const cause =
    error && typeof error === "object" && "cause" in error
      ? error.cause
      : undefined;
  console.error(context, error);
  if (cause !== undefined) console.error(`${context} cause:`, cause);
}

const SERVICE_DOWN = { error: SERVICE_UNAVAILABLE_MESSAGE, safe: true };

/** What the registration form shows: never "wrong details" or a technical text for an outage. */
function registrationError(error: unknown) {
  return { error: isServiceFailure(error) ? SERVICE_UNAVAILABLE_MESSAGE : formatSupabaseError(error) };
}

export async function login(formData: FormData) {
  const usernameOrEmail = (
    (formData.get("username") as string) ||
    (formData.get("email") as string) ||
    ""
  ).trim();
  const password = ((formData.get("password") as string) || "").trim();

  if (!usernameOrEmail || !password) {
    return { error: "Username/Email and password are required" };
  }

  let targetEmail = usernameOrEmail;
  const INVALID = { error: "Invalid username or password" };

  try {
    const supabase = await createClient();
    const admin = createAdminClient();

    const limit = await withinRateLimits(admin, [
      await ipCheck("login", RATE_LIMITS.loginPerIp),
      { key: rateKey("login:id", usernameOrEmail), ...RATE_LIMITS.loginPerIdentifier },
    ], { allowWithoutServiceRole: true });
    if (!limit.allowed) return { error: rateLimitMessage(limit), safe: true };

    if (!usernameOrEmail.includes("@")) {
      // Resolved on the server only; the email is never sent to the browser.
      if (!admin) {
        console.error("LOGIN: username sign-in needs SUPABASE_SERVICE_ROLE_KEY");
        return { error: "Sign in with your email address instead.", safe: true };
      }
      const { data: resolvedEmail, error: lookupError } = await admin.rpc(
        "get_email_by_username",
        { p_username: usernameOrEmail },
      );
      if (lookupError) {
        logSupabaseError("LOGIN: username lookup failed:", lookupError);
        return SERVICE_DOWN;
      }
      if (typeof resolvedEmail !== "string" || !resolvedEmail) return INVALID;
      targetEmail = resolvedEmail;
    }

    const { data: authData, error: authError } =
      await supabase.auth.signInWithPassword({
        email: targetEmail,
        password,
      });

    if (authError || !authData.user) {
      if (authError) {
        // Wrong credentials are routine and not logged; service problems are.
        if (isServiceFailure(authError)) {
          logSupabaseError("SUPABASE AUTH ERROR:", authError);
          return SERVICE_DOWN;
        }
        if (authError.status === 429) {
          logSupabaseError("SUPABASE AUTH ERROR:", authError);
          return { error: RATE_LIMIT_MESSAGE, safe: true };
        }
        if (authError.code === "email_not_confirmed") {
          return { error: formatSupabaseError(authError) };
        }
      }
      return INVALID;
    }

    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, authData.user);
    const next = safeNextPath(formData.get("next"));
    if (next) redirect(next);
    redirect(getRoleHome(role, approvalStatus, isPendingSignup));
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "digest" in err &&
      typeof (err as { digest: string }).digest === "string" &&
      (err as { digest: string }).digest.startsWith("NEXT_REDIRECT")
    ) {
      throw err;
    }
    logSupabaseError("SUPABASE AUTH ERROR:", err);
    return SERVICE_DOWN;
  }
}

export async function register(formData: FormData) {
  const firstName = ((formData.get("firstName") as string) || "").trim();
  const lastName = ((formData.get("lastName") as string) || "").trim();
  const email = ((formData.get("email") as string) || "").trim();
  const username = ((formData.get("username") as string) || "")
    .trim()
    .toLowerCase();
  const password = ((formData.get("password") as string) || "").trim();
  const teamCode = ((formData.get("teamCode") as string) || "")
    .trim()
    .toUpperCase();
  const role = parseRegistrationRole(formData.get("role"));

  if (!role) {
    return { error: "Choose Employee or Manager to continue." };
  }

  if (!email || !password) {
    return { error: "Email and password are required" };
  }

  if (password.length < 6) {
    return { error: "Password must be at least 6 characters" };
  }

  const inputError = validateRegistrationInput({ role, teamCode });
  if (inputError) return { error: inputError };

  const fullName = `${firstName} ${lastName}`.trim() || email.split("@")[0];
  const cleanUsername = normalizeUsername(username, email);

  try {
    const supabase = await createClient();

    // Counted before anything is looked up, so this form cannot be used to test
    // usernames or Team Codes without limit.
    const limit = await withinRateLimits(createAdminClient(), [
      await ipCheck("register", RATE_LIMITS.registerPerIp),
      ...(role === "member" ? [await ipCheck("teamcode", RATE_LIMITS.teamCodePerIp)] : []),
    ]);
    if (!limit.allowed) return { error: rateLimitMessage(limit) };

    // Usernames are unique. Refuse a taken one instead of letting the database
    // quietly rename it, which would make "log in as <username>" open a
    // different account than the person expects.
    const lookupClient = createAdminClient();
    if (lookupClient && cleanUsername) {
      const { data: takenUsername } = await lookupClient
        .from("profiles")
        .select("id")
        .eq("username", cleanUsername)
        .limit(1)
        .maybeSingle();
      if (takenUsername) {
        return { error: "That username is taken. Choose another one." };
      }
    }

    // Managers self-register for Super Admin approval, without a team code.
    if (role === "manager") {
      const adminSupabase = createAdminClient();
      let newUserId: string;

      if (adminSupabase?.auth?.admin) {
        const { data: adminUserData, error: adminUserError } =
          await adminSupabase.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
              full_name: fullName,
              username: cleanUsername,
              role,
              approval_status: "pending",
              is_pending_signup: true,
            },
          });

        if (adminUserError || !adminUserData.user) {
          if (adminUserError) {
            logSupabaseError(
              "SUPABASE MANAGER REGISTRATION ERROR:",
              adminUserError,
            );
            return registrationError(adminUserError);
          }
          return { error: "Failed to create manager account." };
        }
        newUserId = adminUserData.user.id;
      } else {
        const { data: signUpData, error: signUpError } =
          await supabase.auth.signUp({
            email,
            password,
            options: {
              data: {
                full_name: fullName,
                username: cleanUsername,
                role,
                approval_status: "pending",
                is_pending_signup: true,
              },
            },
          });

        if (signUpError || !signUpData.user) {
          if (signUpError) {
            logSupabaseError(
              "SUPABASE MANAGER REGISTRATION ERROR:",
              signUpError,
            );
            return registrationError(signUpError);
          }
          return { error: "Failed to create manager account." };
        }
        if (isExistingUserSignup(signUpData.user)) {
          return { error: "An account with this email already exists." };
        }
        newUserId = signUpData.user.id;
      }

      const db = adminSupabase || supabase;
      const { error: profileError } = await db.from("profiles").upsert(
        {
          id: newUserId,
          email,
          full_name: fullName,
          role,
          approval_status: "pending",
          is_pending_signup: true,
        },
        { onConflict: "id" },
      );
      if (profileError) {
        logSupabaseError("SUPABASE MANAGER PROFILE ERROR:", profileError);
        return registrationError(profileError);
      }

      // Sign in so the session is established, then redirect to the pending gate
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) {
        logSupabaseError("SUPABASE MANAGER SIGN-IN ERROR:", signInError);
        return registrationError(signInError);
      }
      redirect("/pending");
    }

    // Employees join a team using a manager-issued code. The join runs with the
    // service role and the id from our own sign-up result, never from the browser.
    const admin = createAdminClient();
    if (!admin) {
      console.error("REGISTER: employee sign-up needs SUPABASE_SERVICE_ROLE_KEY");
      return { error: "Registration is unavailable right now. Please try again later." };
    }

    const { data: verifiedOrg, error: verifyErr } = await admin.rpc(
      "verify_team_code",
      { p_team_code: teamCode },
    );
    if (verifyErr) {
      logSupabaseError("SUPABASE TEAM CODE VERIFICATION ERROR:", verifyErr);
      return { error: "Could not check the Team Code. Please try again." };
    }
    if (!Array.isArray(verifiedOrg) || verifiedOrg.length === 0) {
      return {
        error: "Invalid Team Secret Code. Please verify with your manager.",
      };
    }

    const { data: signUpData, error: signUpError } = await supabase.auth.signUp(
      {
        email,
        password,
        options: {
          data: {
            full_name: fullName,
            username: cleanUsername,
            role,
          },
        },
      },
    );

    if (signUpError || !signUpData.user) {
      if (signUpError) {
        logSupabaseError("SUPABASE EMPLOYEE REGISTRATION ERROR:", signUpError);
        return registrationError(signUpError);
      }
      return { error: "Failed to register account" };
    }

    if (isExistingUserSignup(signUpData.user)) {
      return { error: "An account with this email already exists." };
    }

    const { data: joined, error: joinRpcError } = await admin.rpc(
      "join_org_by_team_code",
      {
        p_user_id: signUpData.user.id,
        p_team_code: teamCode,
      },
    );

    if (joinRpcError || !joined?.success) {
      logSupabaseError("SUPABASE TEAM JOIN RPC ERROR:", joinRpcError ?? joined);
      return {
        error:
          "Your account was created but joining the team failed. Sign in and ask your manager for help.",
      };
    }
    const initialStatus = joined.approval_status === "approved" ? "approved" : "pending";

    redirect(
      initialStatus === "approved"
        ? "/install?status=approved"
        : "/install?registered=true",
    );
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "digest" in err &&
      typeof (err as { digest: string }).digest === "string" &&
      (err as { digest: string }).digest.startsWith("NEXT_REDIRECT")
    ) {
      throw err;
    }
    logSupabaseError("REGISTRATION ERROR:", err);
    return registrationError(err);
  }
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
