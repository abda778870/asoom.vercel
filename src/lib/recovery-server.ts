import "server-only";
import { adminClient, ApiError } from "./server";
import { encryptRecoveryBundle, validateSnapshot } from "./recovery-bundle";
import { readTelegramSettings } from "./telegram-settings";
import { confirmedDocument, telegramRequest } from "./telegram-client";
export async function createRecoveryBackup(password: string) {
  const { data, error } = await adminClient().rpc("export_business_snapshot");
  if (error)
    throw new ApiError(
      "تعذر تجهيز نسخة كاملة. طبّقي ترحيل 003 وانقلي المرفقات القديمة إلى تليجرام أولاً.",
      409,
    );
  try {
    const snapshot = validateSnapshot(data);
    return { snapshot, bytes: encryptRecoveryBundle(snapshot, password) };
  } catch (e) {
    throw new ApiError((e as Error).message);
  }
}
export async function sendRecoveryBackup(bytes: Buffer, name: string) {
  const { connection } = await readTelegramSettings();
  if (!connection) throw new ApiError("اربطي البوت أولاً");
  const form = new FormData();
  form.append("chat_id", connection.chatId);
  form.append(
    "document",
    new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
    name,
  );
  form.append(
    "caption",
    "ASOOM WORLDS | نسخة استرجاع مشفرة: السجلات ومراجع صور تليجرام. احتفظي بكلمة التشفير خارج المحادثة. لا تتضمن كلمات المرور أو توكن البوت.",
  );
  confirmedDocument(await telegramRequest(connection, "sendDocument", form));
}
