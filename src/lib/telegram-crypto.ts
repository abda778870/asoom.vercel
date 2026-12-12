import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
export interface TelegramConnection {
  token: string;
  chatId: string;
}
export function validateTelegramConnection(
  value: TelegramConnection,
): TelegramConnection {
  const token = value.token.trim(),
    chatId = value.chatId.trim();
  if (!/^\d{5,20}:[A-Za-z0-9_-]{20,200}$/.test(token))
    throw new Error("توكن البوت غير صحيح؛ انسخيه من BotFather دون مسافات.");
  if (
    !/^-?\d{1,24}$/.test(chatId) &&
    !/^@[A-Za-z][A-Za-z0-9_]{4,63}$/.test(chatId)
  )
    throw new Error(
      "معرّف المحادثة غير صحيح؛ أدخلي Chat ID أو اسم القناة العام بصيغة @channel.",
    );
  return { token, chatId };
}
function encryptionKey(secret: string) {
  if (secret.length < 32)
    throw new Error("لم يُضبط مفتاح تشفير التكاملات على الخادم.");
  return Buffer.from(
    hkdfSync("sha256", secret, "asoom-worlds", "telegram-settings-v1", 32),
  );
}
export function encryptTelegramConnection(
  value: TelegramConnection,
  secret: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  cipher.setAAD(Buffer.from("asoom-worlds:telegram:v1"));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(validateTelegramConnection(value)), "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}
export function decryptTelegramConnection(
  value: string,
  secret: string,
): TelegramConnection {
  try {
    const [version, iv, tag, data, ...extra] = value.split(".");
    if (version !== "v1" || extra.length || !iv || !tag || !data)
      throw new Error("format");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(secret),
      Buffer.from(iv, "base64url"),
    );
    decipher.setAAD(Buffer.from("asoom-worlds:telegram:v1"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]);
    return validateTelegramConnection(JSON.parse(plain.toString("utf8")));
  } catch {
    throw new Error(
      "تعذر فك إعدادات تليجرام. أعيدي حفظ الربط من الإعدادات بعد التحقق من مفتاح تشفير الخادم.",
    );
  }
}
