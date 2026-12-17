// Explicit sandbox credentials only. Never fall back to the production chat.
import sharp from "sharp";
import { createHash } from "node:crypto";
import {
  telegramRequest,
  confirmedDocument,
} from "../src/lib/telegram-client.ts";
import { readBoundedResponse } from "../src/lib/server/bounded-response.ts";
const connection = {
  token: process.env.ASOOM_TEST_TELEGRAM_TOKEN || "",
  chatId: process.env.ASOOM_TEST_TELEGRAM_CHAT || "",
};
async function check() {
  if (
    !connection.token ||
    !connection.chatId ||
    connection.chatId === process.env.TELEGRAM_CHAT_ID ||
    !/^-[0-9]+$/.test(connection.chatId)
  )
    throw Error("TEST_CHANNEL_REQUIRED");
  const bytes = await sharp({
    create: { width: 64, height: 64, channels: 3, background: "#6324ae" },
  })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("chat_id", connection.chatId);
  form.set("caption", "ASOOM · synthetic image verification");
  form.set("disable_notification", "true");
  form.set(
    "document",
    new Blob([bytes], { type: "image/png" }),
    "asoom-check.png",
  );
  const result = confirmedDocument(
    await telegramRequest(connection, "sendDocument", form),
  );
  const read = new FormData();
  read.set("file_id", result.document.file_id);
  const meta = await telegramRequest(connection, "getFile", read);
  if (
    !/^documents\/[\w.-]+$/.test(meta.file_path) ||
    meta.file_path.includes("..")
  )
    throw Error();
  const response = await fetch(
    "https://api.telegram.org/file/bot" +
      connection.token +
      "/" +
      meta.file_path,
    { signal: AbortSignal.timeout(15000), redirect: "error" },
  );
  if (
    !response.ok ||
    !(await readBoundedResponse(response, bytes.length)).equals(bytes)
  )
    throw Error();
  console.log(
    "Verified Telegram document SHA256",
    createHash("sha256").update(bytes).digest("hex"),
  );
}
check().catch((e) => {
  console.error(
    e?.message === "TEST_CHANNEL_REQUIRED"
      ? "No dedicated test channel configured. Nothing sent."
      : "Telegram readback not verified.",
  );
  process.exitCode = 1;
});
