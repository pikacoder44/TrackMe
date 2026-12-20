"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRoleHome, resolveUserSystemRole } from "@/lib/auth-rbac";
import { formatSupabaseError } from "@/lib/supabase/error-utils";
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

  try {
    const supabase = await createClient();

    if (!usernameOrEmail.includes("@")) {
      const { data: resolvedEmail, error: rpcErr } = await supabase.rpc(
        "get_email_by_username",
        { p_username: usernameOrEmail },
      );

      if (!rpcErr && resolvedEmail) {
        targetEmail = resolvedEmail;
      } else {
        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("email")
          .ilike("username", usernameOrEmail)
          .maybeSingle();

        if (profileError) {
          logSupabaseError("SUPABASE USERNAME LOOKUP ERROR:", profileError);
          return { error: formatSupabaseError(profileError) };
        }

        if (profile?.email) {
          targetEmail = profile.email;
        } else {
          return { error: "Invalid username or password" };
        }
      }
    }

    const { data: authData, error: authError } =
      await supabase.auth.signInWithPassword({
        email: targetEmail,
        password,
      });

    if (authError || !authData.user) {
      if (authError) {
        logSupabaseError("SUPABASE AUTH ERROR:", authError);
        return { error: formatSupabaseError(authError) };
      }
      return { error: "Invalid username or password" };
    }

    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, authData.user);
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
    return { error: formatSupabaseError(err) };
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
            return { error: formatSupabaseError(adminUserError) };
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
            return { error: formatSupabaseError(signUpError) };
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
        return { error: formatSupabaseError(profileError) };
      }

      // Sign in so the session is established, then redirect to the pending gate
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) {
        logSupabaseError("SUPABASE MANAGER SIGN-IN ERROR:", signInError);
        return { error: formatSupabaseError(signInError) };
      }
      redirect("/pending");
    }

    // Employees join a team using a manager-issued code.
    let orgId: string | null = null;
    let requireApproval = true;

    const { data: orgData, error: orgLookupError } = await supabase
      .from("organizations")
      .select("id, name, require_approval")
      .ilike("team_code", teamCode)
      .maybeSingle();

    if (orgLookupError) {
      logSupabaseError("SUPABASE TEAM CODE LOOKUP ERROR:", orgLookupError);
      return { error: formatSupabaseError(orgLookupError) };
    }

    if (orgData?.id) {
      orgId = orgData.id;
      requireApproval = orgData.require_approval ?? true;
    } else {
      const { data: verifiedOrg, error: verifyErr } = await supabase.rpc(
        "verify_team_code",
        { p_team_code: teamCode },
      );
      if (verifyErr) {
        logSupabaseError("SUPABASE TEAM CODE VERIFICATION ERROR:", verifyErr);
        return { error: formatSupabaseError(verifyErr) };
      }
      if (Array.isArray(verifiedOrg) && verifiedOrg.length > 0) {
        orgId = verifiedOrg[0].organization_id;
      }
    }

    if (!orgId) {
      return {
        error: "Invalid Team Secret Code. Please verify with your manager.",
      };
    }

    const initialStatus = requireApproval ? "pending" : "approved";

    const { data: signUpData, error: signUpError } = await supabase.auth.signUp(
      {
        email,
        password,
        options: {
          data: {
            full_name: fullName,
            username: cleanUsername,
            approval_status: initialStatus,
            role,
          },
        },
      },
    );

    if (signUpError || !signUpData.user) {
      if (signUpError) {
        logSupabaseError("SUPABASE EMPLOYEE REGISTRATION ERROR:", signUpError);
        return { error: formatSupabaseError(signUpError) };
      }
      return { error: "Failed to register account" };
    }

    if (isExistingUserSignup(signUpData.user)) {
      return { error: "An account with this email already exists." };
    }
    const userId = signUpData.user.id;

    const { error: joinRpcError } = await supabase.rpc(
      "join_org_by_team_code",
      {
        p_user_id: userId,
        p_team_code: teamCode,
      },
    );

    if (joinRpcError) {
      logSupabaseError("SUPABASE TEAM JOIN RPC ERROR:", joinRpcError);
      const { error: memberError } = await supabase
        .from("organization_members")
        .upsert(
          {
            organization_id: orgId,
            user_id: userId,
            role: "member",
            approval_status: initialStatus,
          },
          { onConflict: "organization_id,user_id" },
        );
      if (memberError) {
        logSupabaseError("SUPABASE TEAM JOIN ERROR:", memberError);
        return { error: formatSupabaseError(memberError) };
      }

      const { error: profileUpdateError } = await supabase
        .from("profiles")
        .update({
          role: "member",
          approval_status: initialStatus,
          is_pending_signup: initialStatus === "pending",
        })
        .eq("id", userId);
      if (profileUpdateError) {
        logSupabaseError(
          "SUPABASE TEAM JOIN PROFILE ERROR:",
          profileUpdateError,
        );
        return { error: formatSupabaseError(profileUpdateError) };
      }
    }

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
    return { error: formatSupabaseError(err) };
  }
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
