import "server-only";
import { adminClient, ApiError } from "./server";
import {
  decryptTelegramConnection,
  encryptTelegramConnection,
  type TelegramConnection,
} from "./telegram-crypto";

function secret() {
  // Separate stable key recommended; service-role fallback is server-only and domain separated by HKDF.
  return (
    process.env.INTEGRATIONS_ENCRYPTION_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  );
}
export async function readTelegramSettings(allowReplacement = false) {
  const { data, error } = await adminClient()
    .from("integration_settings")
    .select("encrypted_value,verified_at")
    .eq("id", "telegram")
    .maybeSingle();
  const migrationRequired = Boolean(
    error && ["42P01", "PGRST205"].includes(error.code),
  );
  if (error && !migrationRequired)
    throw new ApiError("تعذر قراءة إعدادات تليجرام من قاعدة البيانات.", 503);
  if (data) {
    try {
      return {
        connection: decryptTelegramConnection(data.encrypted_value, secret()),
        source: "settings" as const,
        verifiedAt: data.verified_at as string | null,
        migrationRequired: false,
      };
    } catch (e) {
      if (!allowReplacement) throw new ApiError((e as Error).message, 503);
      return {
        connection: null,
        source: "none" as const,
        verifiedAt: null,
        migrationRequired: false,
      };
    }
  }
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim(),
    chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  return {
    connection: token && chatId ? { token, chatId } : null,
    source: token && chatId ? ("environment" as const) : ("none" as const),
    verifiedAt: null,
    migrationRequired,
  };
}
export async function saveTelegramSettings(
  connection: TelegramConnection,
  actorId: string,
) {
  let encrypted: string;
  try {
    encrypted = encryptTelegramConnection(connection, secret());
  } catch (e) {
    throw new ApiError((e as Error).message, 503);
  }
  const { error } = await adminClient().from("integration_settings").upsert({
    id: "telegram",
    encrypted_value: encrypted,
    updated_by: actorId,
    updated_at: new Date().toISOString(),
    verified_at: new Date().toISOString(),
  });
  if (error)
    throw new ApiError(
      "تعذر حفظ الربط. تأكدي من تطبيق ترحيل 002_telegram_settings.sql وصلاحيات الخادم.",
      503,
    );
}
export function publicTelegramStatus(
  settings: Awaited<ReturnType<typeof readTelegramSettings>>,
) {
  return {
    configured: Boolean(settings.connection),
    source: settings.source,
    chatId: settings.connection?.chatId || "",
    verifiedAt: settings.verifiedAt,
    migrationRequired: settings.migrationRequired,
  };
}
