export type SupabaseConfig =
  | { mode: "local"; error: null }
  | { mode: "invalid"; error: string }
  | { mode: "cloud"; error: null; url: string; key: string };

/** Pure, secret-safe validation shared by the browser and API. Never echo values. */
export function resolveSupabaseConfig(
  rawUrl: string | undefined,
  rawKey: string | undefined,
): SupabaseConfig {
  const url = rawUrl?.trim() || "";
  const key = rawKey?.trim() || "";
  if (!url && !key) return { mode: "local", error: null };
  if (!url || !key)
    return {
      mode: "invalid",
      error:
        "إعداد Supabase غير مكتمل. أضيفي NEXT_PUBLIC_SUPABASE_URL وNEXT_PUBLIC_SUPABASE_ANON_KEY في Vercel لنفس بيئة النشر، ثم أعيدي النشر.",
    };
  try {
    const parsed = new URL(url);
    if (
      !["https:", "http:"].includes(parsed.protocol) ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      parsed.pathname !== "/"
    )
      throw new Error("invalid URL");
  } catch {
    return {
      mode: "invalid",
      error:
        "قيمة NEXT_PUBLIC_SUPABASE_URL غير صحيحة. استخدمي Project URL من Supabase بصيغة https://PROJECT.supabase.co، وليس رابط PostgreSQL، ثم أعيدي النشر.",
    };
  }
  // Public browser configuration must never contain a privileged API key.
  let privileged = key.startsWith("sb_secret_");
  const payload = key.split(".")[1];
  if (payload) {
    try {
      const decoded: unknown = JSON.parse(
        atob(payload.replace(/-/g, "+").replace(/_/g, "/")),
      );
      privileged ||=
        typeof decoded === "object" &&
        decoded !== null &&
        "role" in decoded &&
        decoded.role === "service_role";
    } catch {
      /* Non-JWT publishable keys are supported. */
    }
  }
  if (privileged || /\s/.test(key) || key.includes("://"))
    return {
      mode: "invalid",
      error:
        "راجعي NEXT_PUBLIC_SUPABASE_ANON_KEY: استخدمي Publishable key أو anon العام فقط، وليس رابطاً أو service_role أو Secret key. إذا نُشر مفتاح سري في المتصفح، ألغيه واستبدليه من Supabase.",
    };
  return { mode: "cloud", error: null, url: url.replace(/\/$/, ""), key };
}
