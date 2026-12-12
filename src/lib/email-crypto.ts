import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { realEmail } from "./auth-feedback";
export const emailProviders = {
  gmail: { label: "Gmail", host: "smtp.gmail.com", port: 465 },
  brevo: { label: "Brevo", host: "smtp-relay.brevo.com", port: 587 },
  resend: { label: "Resend", host: "smtp.resend.com", port: 465 },
} as const;
export type EmailConnection = {
  provider: keyof typeof emailProviders;
  user: string;
  password: string;
  from: string;
};
export function validateEmailConnection(
  value: EmailConnection,
): EmailConnection {
  if (
    !value ||
    !Object.hasOwn(emailProviders, value.provider) ||
    typeof value.user !== "string" ||
    !/^\S{1,254}$/.test(value.user.trim()) ||
    typeof value.password !== "string" ||
    !value.password.trim() ||
    value.password.length > 512 ||
    !realEmail(value.from)
  )
    throw new Error(
      "راجعي خدمة البريد واسم الدخول وكلمة مرور التطبيق والمرسل.",
    );
  const from = realEmail(value.from)!;
  if (value.provider === "gmail" && realEmail(value.user) !== from)
    throw new Error(
      "مع Gmail استخدمي نفس البريد للدخول والإرسال، وكلمة مرور تطبيق لا كلمة مرور الحساب.",
    );
  return {
    provider: value.provider,
    user: value.user.trim(),
    password:
      value.provider === "gmail"
        ? value.password.replace(/\s/g, "")
        : value.password.trim(),
    from,
  };
}
function key(secret: string) {
  if (secret.length < 32) throw new Error("مفتاح تشفير الخادم غير جاهز");
  return Buffer.from(
    hkdfSync("sha256", secret, "asoom-worlds", "smtp-settings-v1", 32),
  );
}
export function encryptEmailConnection(value: EmailConnection, secret: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  cipher.setAAD(Buffer.from("asoom-worlds:smtp:v1"));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(validateEmailConnection(value)), "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(".");
}
export function decryptEmailConnection(
  value: string,
  secret: string,
): EmailConnection {
  try {
    const [v, iv, tag, data, ...extra] = value.split(".");
    if (v !== "v1" || extra.length || !iv || !tag || !data) throw new Error();
    const cipher = createDecipheriv(
      "aes-256-gcm",
      key(secret),
      Buffer.from(iv, "base64url"),
    );
    cipher.setAAD(Buffer.from("asoom-worlds:smtp:v1"));
    cipher.setAuthTag(Buffer.from(tag, "base64url"));
    return validateEmailConnection(
      JSON.parse(
        Buffer.concat([
          cipher.update(Buffer.from(data, "base64url")),
          cipher.final(),
        ]).toString("utf8"),
      ),
    );
  } catch {
    throw new Error(
      "تعذر فك إعدادات البريد. أعيدي حفظ الربط من إعدادات بريد النظام؛ لم نعرض بيانات الدخول.",
    );
  }
}
