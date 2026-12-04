import "server-only";
import nodemailer from "nodemailer";
import { ApiError } from "./server";
export function codeMailer() {
  const host = process.env.SMTP_HOST,
    port = Number(process.env.SMTP_PORT || 465),
    user = process.env.SMTP_USER,
    pass = process.env.SMTP_PASSWORD,
    from = process.env.SMTP_FROM;
  if (!host || !user || !pass || !from || ![465, 587].includes(port))
    throw new ApiError(
      "خدمة بريد النظام غير مُعدّة. على المسؤول إعداد SMTP في الاستضافة مرة واحدة؛ لا حاجة لتعديل بريد الموظف من قاعدة البيانات.",
      503,
    );
  return {
    from,
    transport: nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: true,
      auth: { user, pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    }),
  };
}
export async function sendRecoveryMail(
  email: string,
  code: string,
  mailer: ReturnType<typeof codeMailer>,
) {
  if (!/^\d{6,10}$/.test(code))
    throw new ApiError("تعذر تجهيز رمز الاسترداد", 503);
  const result = await mailer.transport.sendMail({
    from: mailer.from,
    to: { address: email, name: "" },
    subject: "ASOOM WORLDS — كود استرداد كلمة المرور",
    text: `كود استرداد حسابك في ASOOM WORLDS: ${code}\nأدخليه في شاشة الاسترداد بالموقع، ثم اختاري كلمة مرور جديدة. لا تشاركي الكود مع أحد. إذا لم تطلبي الاسترداد فتجاهلي الرسالة.`,
    html: `<div dir="rtl" style="font-family:Arial,sans-serif;background:#fbf7f2;padding:32px;color:#513c59"><h2>ASOOM WORLDS</h2><h3>استرداد كلمة المرور</h3><p>أدخلي هذا الكود في شاشة الاسترداد بالموقع:</p><p dir="ltr" style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p><p>الكود للاستخدام مرة واحدة. لا تشاركيه مع أي شخص.</p><p>إذا لم تطلبي الاسترداد فتجاهلي الرسالة.</p></div>`,
  });
  if (!result.accepted?.length)
    throw new Error("Mail provider did not accept message");
}
