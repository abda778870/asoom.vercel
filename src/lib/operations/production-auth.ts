import type { Profile } from "../domain";
import { ORIGINAL_SUPABASE_REF } from "./postgres";

/**
 * Reuse original Supabase getUser + my_profile, not preview-password/session tables.
 * Authentication is revalidated on each request; caller must use THIS profile for authorization,
 * never an old profile copied into a workspace snapshot.
 * This primitive does not enable any production route or create a database session.
 */
export async function authenticateOriginalOperations(
  request: Request,
): Promise<Profile> {
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") !==
    `https://${ORIGINAL_SUPABASE_REF}.supabase.co`
  )
    throw new Error("OPERATIONS_ORIGINAL_PROJECT_REQUIRED");
  if (!/^Bearer \S+$/.test(request.headers.get("authorization") || ""))
    throw new Error("UNAUTHORIZED");
  const { authenticate } = await import("../server");
  const { profile, user } = await authenticate(request);
  if (
    profile.id !== user.id ||
    !profile.active ||
    !["admin", "staff"].includes(profile.role)
  )
    throw new Error("UNAUTHORIZED");
  return profile;
}
