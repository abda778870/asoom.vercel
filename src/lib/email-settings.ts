import "server-only";
import { adminClient, ApiError } from "./server";
import {
  decryptEmailConnection,
  encryptEmailConnection,
  type EmailConnection,
} from "./email-crypto";
function key() {
  return (
    process.env.INTEGRATIONS_ENCRYPTION_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  );
}
export async function readEmailSettings(replacement = false) {
  const admin = adminClient();
  const { data: ready, error: readinessError } = await admin.rpc(
    "email_settings_ready",
  );
  if (readinessError) {
    if (["PGRST202", "42883", "42P01"].includes(readinessError.code))
      return { connection: null, verifiedAt: null, migrationRequired: true };
    throw new ApiError(
      "تعذر التحقق من جاهزية إعداد بريد النظام. حاولي مجدداً.",
      503,
    );
  }
  if (ready !== true)
    return { connection: null, verifiedAt: null, migrationRequired: true };
  const { data, error } = await admin
    .from("integration_settings")
    .select("encrypted_value,verified_at")
    .eq("id", "smtp")
    .maybeSingle();
  const migrationRequired = Boolean(
    error && ["42P01", "PGRST205"].includes(error.code),
  );
  if (error && !migrationRequired)
    throw new ApiError("تعذر تحميل ربط بريد النظام. حاولي مجدداً.", 503);
  let connection: EmailConnection | null = null;
  if (data) {
    try {
      connection = decryptEmailConnection(data.encrypted_value, key());
    } catch (error) {
      if (!replacement) throw new ApiError((error as Error).message, 503);
    }
  }
  return {
    connection,
    verifiedAt: data?.verified_at || null,
    migrationRequired,
  };
}
export async function saveEmailSettings(
  connection: EmailConnection,
  actorId: string,
) {
  let encrypted: string;
  try {
    encrypted = encryptEmailConnection(connection, key());
  } catch {
    throw new ApiError(
      "تعذر تشفير ربط البريد. تحققي من إعداد مفتاح الخادم.",
      503,
    );
  }
  const { error } = await adminClient().from("integration_settings").upsert({
    id: "smtp",
    encrypted_value: encrypted,
    updated_by: actorId,
    updated_at: new Date().toISOString(),
    verified_at: new Date().toISOString(),
  });
  if (error)
    throw new ApiError(
      "تعذر حفظ ربط البريد. يلزم تطبيق تحديث الجداول 007 مرة واحدة عبر مسار التحديث الآمن.",
      503,
    );
}
