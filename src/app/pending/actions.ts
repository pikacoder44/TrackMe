"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  RATE_LIMITS,
  rateKey,
  rateLimitMessage,
  withinRateLimits,
} from "@/lib/rate-limit";

const MESSAGES: Record<string, string> = {
  not_found: "This invitation is no longer available.",
  not_pending: "This invitation was already answered.",
  expired: "This invitation has expired. Ask your manager to send a new one.",
  already_in_team: "You are already on a team. Ask your manager to move you.",
  not_a_member_account: "Only employee accounts can accept this invitation.",
};

/** The database decides who may answer; this forwards the signed-in user's choice. */
export async function respondToInvitation(
  invitationId: string,
  accept: boolean,
): Promise<{ ok: true; accepted: boolean } | { ok: false; error: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(invitationId)) {
    return { ok: false, error: MESSAGES.not_found };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Please sign in again." };

  // Limited per account so a stolen session cannot probe invitation ids.
  const limit = await withinRateLimits(
    createAdminClient(),
    [{ key: rateKey("invite-answer:user", user.id), ...RATE_LIMITS.inviteAnswerPerUser }],
    { allowWithoutServiceRole: true },
  );
  if (!limit.allowed) return { ok: false, error: rateLimitMessage(limit) };

  const { data, error } = await supabase.rpc("respond_to_invitation", {
    p_invitation_id: invitationId,
    p_accept: accept,
  });
  if (error) return { ok: false, error: "Could not answer the invitation. Please try again." };
  if (!data?.ok) {
    return { ok: false, error: MESSAGES[data?.code as string] ?? MESSAGES.not_found };
  }

  revalidatePath("/", "layout");
  return { ok: true, accepted: accept };
}
