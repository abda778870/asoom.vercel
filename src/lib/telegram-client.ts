import {
  type TelegramConnection,
  validateTelegramConnection,
} from "./telegram-crypto";

/** Never surface Telegram responses/errors, which can contain tokens or private chat details. */
export async function telegramRequest(
  connection: TelegramConnection,
  method: "getMe" | "sendMessage" | "sendDocument",
  body?: FormData,
  request: typeof fetch = fetch,
): Promise<void> {
  const { token } = validateTelegramConnection(connection);
  try {
    const response = await request(
      `https://api.telegram.org/bot${token}/${method}`,
      {
        method: "POST",
        body,
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      },
    );
    const result = await response.json();
    if (!response.ok || result.ok !== true) throw new Error("unconfirmed");
  } catch {
    throw new Error(
      "لم يؤكد تليجرام نجاح العملية. تحققي من التوكن ومعرّف المحادثة وصلاحية البوت في القناة، ثم أعيدي المحاولة.",
    );
  }
}
export async function testTelegramConnection(
  connection: TelegramConnection,
  request: typeof fetch = fetch,
) {
  await telegramRequest(connection, "getMe", undefined, request);
  const form = new FormData();
  form.append("chat_id", connection.chatId);
  form.append(
    "text",
    "ASOOM WORLDS 💜 تم اختبار ربط البوت بهذه المحادثة. هذه رسالة اختبار وليست نسخة احتياطية.",
  );
  await telegramRequest(connection, "sendMessage", form, request);
}
