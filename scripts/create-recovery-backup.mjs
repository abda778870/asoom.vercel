import { checkAutomation } from "./check-automation.mjs";
import { appendFileSync } from "node:fs";
/** @param {Record<string,string|undefined>} env
 * @param {typeof fetch} request */
export async function createScheduledRecovery(
  env = process.env,
  request = fetch,
) {
  if (!env.APP_URL || !env.CRON_SECRET) return { skipped: true };
  if (checkAutomation("archive", env).state !== "ready")
    throw new Error("Portable recovery configuration is invalid.");
  try {
    const response = await request(
      `${env.APP_URL.replace(/\/$/, "")}/api/cron/recovery-backup`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.CRON_SECRET}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ password: env.BACKUP_ENCRYPTION_PASSWORD }),
        redirect: "error",
        signal: AbortSignal.timeout(55000),
      },
    );
    const data = await response.json();
    if (!response.ok || data.ok !== true || data.delivered !== true)
      throw new Error();
    return { skipped: false };
  } catch {
    throw new Error(
      "Portable recovery backup was not confirmed. Check migration 003, legacy media migration, bot configuration and recovery bundle size. The separate pg_dump backup may have completed; check its step.",
    );
  }
}
// Deliberately no response bodies or secret values in logs.
if (process.argv[1]?.endsWith("create-recovery-backup.mjs")) {
  createScheduledRecovery()
    .then((result) => {
      const text = result.skipped
        ? "Portable recovery bundle skipped: add APP_URL and CRON_SECRET. The full database backup is separate."
        : "Portable encrypted recovery bundle confirmed by Telegram.";
      console.log(result.skipped ? `::warning::${text}` : text);
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${text}\n`);
    })
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
