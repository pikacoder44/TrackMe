import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Browsers a person has connected from the website. The extension makes a random key and keeps
 * it; only a hash bound to the account is stored here. Without a registered key the server does
 * not connect a browser by itself, so a reinstalled extension (which has lost its key) always
 * needs the person's click.
 *
 * Kept in extension_pairing_codes as an already used row: it can never be traded for a session,
 * the "new code" button deletes unused rows only, and it goes with the account. A future cleanup
 * of used codes would only make people click again.
 */
const hashDevice = (userId: string, deviceKey: string) =>
  createHash("sha256").update(`device\n${userId}\n${deviceKey}`).digest("hex");

export function validateDeviceKey(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

export async function registerDevice(admin: SupabaseClient, userId: string, deviceKey: string) {
  const now = new Date().toISOString();
  const { error } = await admin
    .from("extension_pairing_codes")
    .insert({ user_id: userId, code_hash: hashDevice(userId, deviceKey), expires_at: now, used_at: now });
  // 23505: already registered.
  return !error || error.code === "23505";
}

export async function isDeviceRegistered(admin: SupabaseClient, userId: string, deviceKey: string) {
  const { data, error } = await admin
    .from("extension_pairing_codes")
    .select("id")
    .eq("user_id", userId)
    .eq("code_hash", hashDevice(userId, deviceKey));
  return error ? null : data.length > 0;
}

export async function forgetDevice(admin: SupabaseClient, userId: string, deviceKey: string) {
  const { error } = await admin
    .from("extension_pairing_codes")
    .delete()
    .eq("user_id", userId)
    .eq("code_hash", hashDevice(userId, deviceKey));
  return !error;
}
