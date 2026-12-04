import type { SupabaseClient } from "@supabase/supabase-js";
import { authFeedback, realEmail } from "./auth-feedback";

type RecoveryAuth = Pick<
  SupabaseClient["auth"],
  "resetPasswordForEmail" | "verifyOtp" | "updateUser" | "signOut"
>;
export function normalizeRecoveryCode(value: string) {
  const digits = value
    .trim()
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0));
  return /^\d{6,10}$/.test(digits) ? digits : null;
}
export async function requestRecoveryCode(
  auth: RecoveryAuth,
  value: string,
  origin: string,
) {
  const email = realEmail(value);
  if (!email)
    throw new Error("أدخلي بريد الحساب الحقيقي المسجّل، وليس اسم المستخدم.");
  try {
    const { error } = await auth.resetPasswordForEmail(email, {
      redirectTo: `${new URL(origin).origin}/reset-password`,
    });
    if (error) throw new Error(authFeedback(error, "recovery"));
  } catch (error) {
    // Only our fixed safe provider feedback is exposed, never a response body or token.
    if (error instanceof Error && error.message.startsWith("محاولات كثيرة"))
      throw error;
    throw new Error(authFeedback(null, "recovery"));
  }
  return email;
}
export async function verifyRecoveryCode(
  auth: RecoveryAuth,
  email: string,
  value: string,
) {
  const normalizedEmail = realEmail(email),
    token = normalizeRecoveryCode(value);
  if (!normalizedEmail || !token)
    throw new Error("أدخلي الكود الرقمي كما وصلك في البريد (6 إلى 10 أرقام).");
  let result;
  try {
    result = await auth.verifyOtp({
      email: normalizedEmail,
      token,
      type: "recovery",
    });
  } catch {
    throw new Error("تعذر التحقق من الكود. تحققي من الاتصال وحاولي مجدداً.");
  }
  if (result.error || !result.data.session)
    throw new Error(
      result.error?.status === 429
        ? authFeedback(result.error, "recovery")
        : "الكود غير صحيح أو انتهت صلاحيته. تأكدي من آخر رسالة أو اطلبي كوداً جديداً.",
    );
  const identityEmail = realEmail(
    result.data.user?.email || result.data.session.user.email || "",
  );
  if (identityEmail !== normalizedEmail)
    throw new Error(
      "لم تتطابق جلسة التحقق مع البريد المطلوب. ابدئي الاستعادة من جديد.",
    );
  return result.data.session.user.id;
}
export async function saveRecoveredPassword(
  auth: RecoveryAuth,
  password: string,
) {
  if (password.length < 10 || password.length > 128)
    throw new Error("اختاري كلمة مرور من 10 إلى 128 حرفاً.");
  try {
    const { error } = await auth.updateUser({ password });
    if (error) throw new Error();
  } catch {
    throw new Error(authFeedback(null, "update"));
  }
  // A failed logout must never be reported as a failed password save.
  try {
    const { error } = await auth.signOut({ scope: "local" });
    return { signedOut: !error };
  } catch {
    return { signedOut: false };
  }
}
