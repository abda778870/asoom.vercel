import { NextResponse } from "next/server";
import {
  adminClient,
  ApiError,
  errorResponse,
  rateLimit,
  readJson,
} from "@/lib/server";
import { realEmail } from "@/lib/auth-feedback";
import { codeMailer, sendRecoveryMail } from "@/lib/code-mailer";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const body = await readJson(request, 1024),
      email = typeof body?.email === "string" ? realEmail(body.email) : null;
    if (!email) throw new ApiError("أدخلي بريد الاسترداد الحقيقي المسجّل");
    await rateLimit(request, "system-recovery", 5, 900);
    await rateLimit(request, "system-recovery-email", 1, 60, email);
    const mailer = await codeMailer();
    try {
      const admin = adminClient();
      // Generates a native Supabase recovery proof WITHOUT sending its default link email.
      // Does not create a user; verification still uses verifyOtp(type: recovery).
      const { data, error } = await admin.auth.admin.generateLink({
        type: "recovery",
        email,
      });
      if (
        !error &&
        data.user?.email_confirmed_at &&
        data.user.email?.toLowerCase() === email
      ) {
        const { data: profile, error: profileError } = await admin
          .from("profiles")
          .select("active")
          .eq("id", data.user.id)
          .maybeSingle();
        if (!profileError && profile?.active)
          await sendRecoveryMail(email, data.properties.email_otp, mailer);
      }
    } catch {
      // Same public response for missing, inactive and undeliverable addresses: no account enumeration.
      // Never claim delivery or log provider errors containing tokens / addresses.
    } finally {
      mailer.transport.close();
    }
    return NextResponse.json(
      {
        message:
          "إذا كان البريد مؤكداً ومسجلاً لحساب فعّال، فسيصلك كود من ASOOM WORLDS. راجعي الوارد والرسائل غير المرغوب فيها؛ قبول الطلب لا يضمن التسليم.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
