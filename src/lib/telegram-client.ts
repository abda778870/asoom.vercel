import { readBoundedResponse } from "./server/bounded-response";
import {
  type TelegramConnection,
  validateTelegramConnection,
} from "./telegram-crypto";

/** Never surface Telegram responses/errors, which can contain tokens or private chat details. */
export async function telegramRequest(
  connection: TelegramConnection,
  method: "getMe" | "sendMessage" | "sendDocument" | "getFile",
  body?: FormData,
  request: typeof fetch = fetch,
): Promise<unknown> {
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
    const result = JSON.parse(
      (await readBoundedResponse(response, 512 * 1024)).toString("utf8"),
    );
    if (!response.ok || result.ok !== true) throw new Error("unconfirmed");
    return result.result;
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

export interface TelegramDocument {
  message_id: number;
  document: { file_id: string; file_unique_id: string; file_size?: number };
}
export function confirmedDocument(value: unknown): TelegramDocument {
  const result = value as TelegramDocument;
  if (
    !result ||
    !Number.isSafeInteger(result.message_id) ||
    result.message_id <= 0 ||
    typeof result.document?.file_id !== "string" ||
    !/^[A-Za-z0-9_-]{5,512}$/.test(result.document.file_id) ||
    typeof result.document.file_unique_id !== "string" ||
    !/^[A-Za-z0-9_-]{1,512}$/.test(result.document.file_unique_id) ||
    (result.document.file_size !== undefined &&
      (!Number.isSafeInteger(result.document.file_size) ||
        result.document.file_size <= 0))
  )
    throw new Error("لم يُرجع تليجرام مرجع ملف صالحاً؛ لم يُحفظ المرفق.");
  return result;
}
