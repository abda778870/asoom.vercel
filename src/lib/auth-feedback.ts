export function realEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
    !email.endsWith("@staff.asoom.internal")
    ? email
    : null;
}
export function authFeedback(
  error: { code?: string; status?: number } | null | undefined,
  purpose: "login" | "recovery" | "update" = "login",
) {
  if (
    error?.status === 429 ||
    ["over_email_send_rate_limit", "over_request_rate_limit"].includes(
      error?.code || "",
    )
  )
    return "محاولات كثيرة أو تجاوز حد إرسال البريد. انتظري قليلاً قبل المحاولة مجدداً.";
  if (error?.code === "email_not_confirmed")
    return "البريد لم يُؤكَّد بعد. افتحي رسالة تأكيد حسابك أو راجعي مسؤول المشروع.";
  if (
    [
      "otp_expired",
      "flow_state_expired",
      "flow_state_not_found",
      "bad_code_verifier",
    ].includes(error?.code || "")
  )
    return "رابط التأكيد منتهي أو غير صالح لهذا المتصفح. اطلبي رابطاً جديداً وافتحيه في المتصفح نفسه.";
  if (purpose === "recovery")
    return "تعذر إرسال رابط الاستعادة. تحققي من الاتصال؛ وقد يحتاج مسؤول المشروع مراجعة SMTP وحدود إرسال البريد ورابط /reset-password المسموح في Supabase. لم نغيّر كلمة المرور.";
  if (purpose === "update")
    return "تعذر تحديث الحساب. تحققي من الاتصال وصلاحية الجلسة؛ قد تطلب الخدمة إعادة التحقق من الهوية أو كلمة مرور أقوى. لم نتأكد من حفظ التغيير.";
  return "تعذر تسجيل الدخول. راجعي البريد أو اسم المستخدم وكلمة المرور، وتأكدي أن الموقع مرتبط بنفس مشروع حسابك.";
}
