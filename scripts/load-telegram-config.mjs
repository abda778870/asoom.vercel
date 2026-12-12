import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkAutomation } from "./check-automation.mjs";

/** Resolve credentials privately. Never log response bodies or values.
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} request
 */
export async function loadTelegramConfig(env = process.env, request = fetch) {
  let token = env.TELEGRAM_BOT_TOKEN?.trim(),
    chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    if (checkAutomation("archive", env).state !== "ready")
      throw new Error(
        "Configure APP_URL and CRON_SECRET to use the Telegram connection saved in application settings.",
      );
    try {
      const response = await request(
        `${env.APP_URL.replace(/\/$/, "")}/api/cron/backup-config`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
          redirect: "error",
          signal: AbortSignal.timeout(20000),
          cache: "no-store",
        },
      );
      if (!response.ok) throw new Error("not configured");
      const result = await response.json();
      token = result.token;
      chatId = result.chatId;
    } catch {
      throw new Error(
        "Could not retrieve the saved Telegram connection. Check the deployed application, matching CRON_SECRET, migration 002 and the saved bot settings.",
      );
    }
  }
  if (
    typeof token !== "string" ||
    !/^\d{5,20}:[A-Za-z0-9_-]{20,200}$/.test(token) ||
    typeof chatId !== "string" ||
    !/^(?:-?\d{1,24}|@[A-Za-z][A-Za-z0-9_]{4,63})$/.test(chatId)
  )
    throw new Error(
      "Telegram connection is invalid; no credentials were exported.",
    );
  return { token, chatId };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const main = async () => {
    try {
      const { token, chatId } = await loadTelegramConfig();
      if (!process.env.GITHUB_ENV)
        throw new Error("Run this helper within the backup workflow.");
      // GitHub consumes mask commands before subsequent step output. Values never enter outputs/artifacts.
      console.log(`::add-mask::${token}`);
      console.log(`::add-mask::${chatId}`);
      appendFileSync(
        process.env.GITHUB_ENV,
        `TELEGRAM_BOT_TOKEN=${token}\nTELEGRAM_CHAT_ID=${chatId}\n`,
      );
      console.log(
        "Telegram credentials prepared privately for the backup step.",
      );
    } catch (e) {
      console.error(e.message);
      process.exitCode = 1;
    }
  };
  void main();
}
