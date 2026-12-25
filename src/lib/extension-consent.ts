import type { SupabaseClient } from "@supabase/supabase-js";

/** Takes back the agreement to automatic connection, so the next one asks again. */
export async function withdrawTrackingConsent(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { tracking_consent_at: null },
  });
  return !error;
}
