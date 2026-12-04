import { NextResponse } from "next/server";
import {
  authenticate,
  ApiError,
  errorResponse,
  rateLimit,
  readJson,
} from "@/lib/server";
import { readEmailSettings, saveEmailSettings } from "@/lib/email-settings";
import { validateEmailConnection } from "@/lib/email-crypto";
import { codeMailer, mailerForConnection } from "@/lib/code-mailer";
import { realEmail } from "@/lib/auth-feedback";
export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
async function authorize(request: Request) {
  const auth = await authenticate(request);
  if (auth.profile.role !== "admin")
    throw new ApiError("إعداد بريد النظام لإدارة النظام فقط", 403);
  return auth;
}
export async function GET(request: Request) {
  try {
    await authorize(request);
    const settings = await readEmailSettings();
    return NextResponse.json(
      {
        configured: Boolean(settings.connection),
        provider: settings.connection?.provider || "gmail",
        user: settings.connection?.user || "",
        from: settings.connection?.from || "",
        verifiedAt: settings.verifiedAt,
        migrationRequired: settings.migrationRequired,
        environmentConfigured: Boolean(
          process.env.SMTP_HOST &&
          process.env.SMTP_USER &&
          process.env.SMTP_PASSWORD &&
          process.env.SMTP_FROM,
        ),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const { profile, user } = await authorize(request);
    await rateLimit(request, "email-settings", 5, 900, profile.id);
    const body = await readJson(request, 4096);
    if (!body || !["save", "test"].includes(body.action))
      throw new ApiError("عملية غير صالحة");
    const recipient =
      typeof body.testEmail === "string"
        ? realEmail(body.testEmail)
        : realEmail(user.email || "");
    if (!recipient) throw new ApiError("أدخلي بريدك لاستلام رسالة الاختبار");
    let connection;
    let mailer;
    if (body.action === "save") {
      const saved = await readEmailSettings(Boolean(body.password));
      if (saved.migrationRequired)
        throw new ApiError(
          "يلزم تحديث الجداول 007 مرة واحدة لحفظ إعداد البريد من داخل النظام.",
          503,
        );
      try {
        connection = validateEmailConnection({
          provider: body.provider,
          user: body.user,
          from: body.provider === "gmail" ? body.user : body.from,
          password:
            body.password ||
            (saved.connection?.provider === body.provider &&
            saved.connection?.user === body.user
              ? saved.connection?.password
              : ""),
        });
      } catch (error) {
        throw new ApiError((error as Error).message);
      }
      mailer = mailerForConnection(connection);
    } else mailer = await codeMailer();
    try {
      await mailer.transport.verify();
      const result = await mailer.transport.sendMail({
        from: mailer.from,
        to: { address: recipient, name: "" },
        subject: "ASOOM WORLDS — اختبار بريد النظام",
        text: "هذه رسالة اختبار ربط بريد ASOOM WORLDS. هذا ليس كود استرداد ولا يغير أي كلمة مرور. إذا وصلتك الرسالة، فالرجاء التأكد من ظهور اسم المرسل والوارد بشكل صحيح.",
      });
      if (!result.accepted?.length) throw new Error();
    } catch {
      throw new ApiError(
        "فشل اختبار البريد. راجعي بريد الدخول وكلمة مرور التطبيق والمرسل الموثق. لم نحفظ إعداداً جديداً؛ تفاصيل الخدمة وكلمة المرور لا تُعرض هنا.",
        502,
      );
    } finally {
      mailer.transport.close();
    }
    if (connection) await saveEmailSettings(connection, profile.id);
    return NextResponse.json(
      {
        message: connection
          ? "تم حفظ ربط البريد مشفّراً وقبلت خدمة البريد رسالة الاختبار. تأكدي من وصولها في الوارد أو Spam؛ هذا ليس ضماناً للتسليم."
          : "قبلت خدمة البريد رسالة الاختبار. تحققي من وصولها؛ لم نغير بيانات الربط.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
