import "server-only";
import nodemailer from "nodemailer";
import { ApiError } from "./server";
import { readEmailSettings } from "./email-settings";
import { emailProviders, type EmailConnection } from "./email-crypto";
export function mailerForConnection(connection: EmailConnection) {
  const preset = emailProviders[connection.provider];
  return makeMailer(
    preset.host,
    preset.port,
    connection.user,
    connection.password,
    connection.from,
  );
}
function makeMailer(
  host: string,
  port: number,
  user: string,
  pass: string,
  from: string,
) {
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
export async function codeMailer() {
  const saved = await readEmailSettings();
  if (saved.connection) return mailerForConnection(saved.connection);
  const host = process.env.SMTP_HOST,
    port = Number(process.env.SMTP_PORT || 465),
    user = process.env.SMTP_USER,
    pass = process.env.SMTP_PASSWORD,
    from = process.env.SMTP_FROM;
  if (!host || !user || !pass || !from || ![465, 587].includes(port))
    throw new ApiError(
      "بريد النظام غير مربوط بعد. افتحي الإعدادات ← بريد النظام، واحفظي خدمة البريد واختبريها مرة واحدة.",
      503,
    );
  return makeMailer(host, port, user, pass, from);
}
export async function sendRecoveryMail(
  email: string,
  code: string,
  mailer: Awaited<ReturnType<typeof codeMailer>>,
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
