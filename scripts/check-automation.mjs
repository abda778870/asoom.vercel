import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const requirements = {
  archive: ["APP_URL", "CRON_SECRET"],
  backup: [
    "SUPABASE_DB_URL",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "BACKUP_ENCRYPTION_PASSWORD",
  ],
};

/**
 * Inspect names/format only. Never return, log, or write secret values.
 * @param {"archive" | "backup"} kind
 * @param {Record<string, string | undefined>} env
 */
export function checkAutomation(kind, env = process.env) {
  let required = requirements[kind];
  if (!required) throw new Error("Unknown automation. Use archive or backup.");
  const savedBot =
    kind === "backup" &&
    !(env.TELEGRAM_BOT_TOKEN?.trim() && env.TELEGRAM_CHAT_ID?.trim());
  if (savedBot)
    required = [
      "SUPABASE_DB_URL",
      "BACKUP_ENCRYPTION_PASSWORD",
      "APP_URL",
      "CRON_SECRET",
    ];
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length) return { state: "unconfigured", missing, invalid: [] };

  const invalid = [];
  if (kind === "archive" || savedBot) {
    try {
      const url = new URL(env.APP_URL);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== "/" ||
        env.APP_URL !== env.APP_URL.trim()
      )
        invalid.push(
          "APP_URL must be the HTTPS site origin, without credentials, a path, query, or fragment.",
        );
    } catch {
      invalid.push("APP_URL must be a valid HTTPS site origin.");
    }
    if (env.CRON_SECRET.length < 32 || /[\r\n]/.test(env.CRON_SECRET)) {
      invalid.push(
        "CRON_SECRET must contain at least 32 characters and no line breaks; use the same value on the application server.",
      );
    }
  }
  if (kind === "backup") {
    try {
      const url = new URL(env.SUPABASE_DB_URL);
      if (!["postgres:", "postgresql:"].includes(url.protocol)) {
        invalid.push("SUPABASE_DB_URL must be a PostgreSQL connection URL.");
      }
    } catch {
      invalid.push(
        "SUPABASE_DB_URL must be a valid PostgreSQL connection URL.",
      );
    }
  }
  return { state: invalid.length ? "invalid" : "ready", missing: [], invalid };
}

/**
 * @param {"archive" | "backup"} kind
 * @param {Record<string, string | undefined>} env
 */
export function runPreflight(kind, env = process.env) {
  const result = checkAutomation(kind, env);
  const label =
    kind === "archive" ? "Image archive retry" : "Encrypted database backup";
  if (env.GITHUB_OUTPUT) {
    appendFileSync(
      env.GITHUB_OUTPUT,
      `ready=${result.state === "ready"}\nstate=${result.state}\n`,
    );
  }
  let summary;
  if (result.state === "unconfigured") {
    const names = result.missing.join(", ");
    console.log(
      `::${kind === "backup" ? "error" : "warning"} title=Optional automation skipped::${label} was NOT performed. Missing repository secrets: ${names}. See the workflow summary for setup instructions.`,
    );
    summary = `## ⏸ ${label}: skipped — setup required\n\nلم تُنفّذ ${kind === "archive" ? "أرشفة الصور" : "النسخة الاحتياطية"} لأن الإعدادات لم تكتمل. هذه ليست عملية أرشفة أو نسخ ناجحة.\n\nأضيفي القيم التالية من **Settings → Secrets and variables → Actions → New repository secret**:\n\n${result.missing.map((name) => `- \`${name}\``).join("\n")}\n\n`;
    summary +=
      kind === "archive"
        ? "- `APP_URL`: رابط الموقع المنشور الذي تستخدمينه، يبدأ بـ HTTPS، دون مسار `/api/cron/archive`.\n- `CRON_SECRET`: نفس السر في إعدادات خادم التطبيق، بطول 32 حرفاً على الأقل. لا ترسليه في المحادثة.\n- بعد إضافة القيم، شغّلي **Run workflow**. أعيدي نشر الموقع إذا تغيّرت متغيرات الخادم.\n"
        : "راجعي قسم النسخ اليومي المشفّر في README.md، ثم شغّلي **Run workflow** بعد إضافة الأسرار. لم يتم الاتصال بقاعدة البيانات أو إرسال أي ملف في هذا التشغيل.\n";
  } else if (result.state === "invalid") {
    console.error(
      `::error title=Automation configuration invalid::${result.invalid.join(" ")}`,
    );
    summary = `## ❌ ${label}: invalid configuration\n\nلم تُنفّذ العملية. أصلحي الإعدادات التالية ثم أعيدي المحاولة:\n\n${result.invalid.map((message) => `- ${message}`).join("\n")}\n`;
  } else {
    console.log(
      `${label}: required settings are present. Connection/delivery will be verified by the execution step.`,
    );
    summary = `## ${label}: configuration check passed\n\nالإعدادات المطلوبة موجودة. هذا الفحص لا يؤكد نجاح الاتصال أو التسليم؛ راجعي نتيجة خطوة التنفيذ التالية.\n`;
  }
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  return result.state === "invalid" ||
    (kind === "backup" && result.state !== "ready")
    ? 1
    : 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = runPreflight(process.argv[2]);
  } catch {
    console.error(
      "Automation preflight could not run. Check the workflow arguments and output paths.",
    );
    process.exitCode = 1;
  }
}
