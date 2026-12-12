import type { SupabaseClient } from "@supabase/supabase-js";

export class StaffLoginUnavailable extends Error {}
/** Server callers must rate-limit first. Never return the resolved email or an account-existence flag. */
export async function usernameSession(
  admin: SupabaseClient,
  auth: SupabaseClient,
  username: string,
  password: string,
) {
  const { data: profile, error: lookupError } = await admin
    .from("profiles")
    .select("id,active,deleted_at")
    .eq("username", username.toLowerCase())
    .is("deleted_at", null)
    .maybeSingle();
  if (lookupError) throw new StaffLoginUnavailable();
  const identity = profile
    ? await admin.auth.admin.getUserById(profile.id)
    : null;
  if (identity?.error) throw new StaffLoginUnavailable();
  // Always authenticate, including an unknown username. Do not expose real email to the browser.
  const { data, error } = await auth.auth.signInWithPassword({
    email: identity?.data.user?.email || "unknown-user@staff.asoom.internal",
    password,
  });
  if (
    error ||
    !profile?.active ||
    profile.deleted_at != null ||
    !data.session ||
    data.user?.id !== profile.id
  )
    return null;
  return data.session;
}
