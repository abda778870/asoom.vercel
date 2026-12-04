import type { SupabaseClient } from "@supabase/supabase-js";

/** Supports Supabase's automatic implicit/PKCE handling plus explicit recovery/invite templates.
 * Never logs or returns the URL/token. A normal signed-in user may also change their own password.
 */
export async function recoverySession(
  auth: Pick<
    SupabaseClient["auth"],
    "getSession" | "exchangeCodeForSession" | "verifyOtp"
  >,
  href: string,
) {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  if (
    url.searchParams.has("error") ||
    hash.has("error") ||
    url.searchParams.has("error_code") ||
    hash.has("error_code")
  )
    throw new Error(
      "رابط الدعوة أو الاستعادة غير صالح أو منتهي. اطلبي رابطاً جديداً؛ لا تشاركي الرابط.",
    );
  const token = url.searchParams.get("token_hash");
  if (token) {
    const type = url.searchParams.get("type");
    if (type !== "recovery" && type !== "invite")
      throw new Error("نوع رابط التأكيد غير مدعوم في هذه الصفحة.");
    const { data, error } = await auth.verifyOtp({ token_hash: token, type });
    if (error || !data.session)
      throw new Error(
        "تعذر تأكيد الرابط. قد يكون منتهياً أو مستخدماً؛ اطلبي رابطاً جديداً.",
      );
    return data.session;
  }
  const { data, error } = await auth.getSession();
  if (error)
    throw new Error(
      "تعذر قراءة جلسة الاستعادة؛ تحققي من الاتصال وافتحي رابطاً جديداً في نفس المتصفح.",
    );
  if (data.session) return data.session;
  const code = url.searchParams.get("code");
  if (code) {
    const result = await auth.exchangeCodeForSession(code);
    if (result.error || !result.data.session)
      throw new Error(
        "تعذر فتح رابط الاستعادة في هذا المتصفح. اطلبي رابطاً جديداً وافتحيه في المتصفح نفسه.",
      );
    return result.data.session;
  }
  return null;
}
