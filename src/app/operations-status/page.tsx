import { operationsConnectionShapes } from "@/lib/operations/postgres";
import Link from "next/link";
import { GET as readiness } from "@/app/api/operations/health/route";
import {
  productionOperationsEnabled,
  withProductionOperations,
} from "@/lib/operations/production-context";
import { operationsDb } from "@/lib/operations/store";
import { readTelegramSettings } from "@/lib/telegram-settings";
import { telegramRequest } from "@/lib/telegram-client";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "ASOOM — حالة التشغيل",
  robots: { index: false, follow: false },
};
let provider: { at: number; result: Promise<string> } | undefined;
async function archiveReadiness() {
  if (provider && Date.now() - provider.at < 300000) return provider.result;
  const result = withProductionOperations(undefined, async () => {
    const { connection } = await readTelegramSettings();
    if (!connection) return "NOT_CONFIGURED";
    const bot = (await telegramRequest(connection, "getMe")) as { id?: number };
    if (String(bot.id) !== connection.token.split(":")[0])
      return "BOT_MISMATCH";
    const db = await operationsDb();
    const sample = await db.query<{ file_id: string }>(
      "select file_id from public.media_archive where status='sent' and file_id is not null and bot_id=$1 order by created_at limit 1",
      [String(bot.id)],
    );
    if (!sample.rows[0]) return "BOT_CONFIRMED_NO_EXISTING_SAMPLE";
    const form = new FormData();
    form.append("file_id", sample.rows[0].file_id);
    const reference = (await telegramRequest(connection, "getFile", form)) as {
      file_path?: string;
    };
    return reference.file_path
      ? "ORIGINAL_BOT_AND_EXISTING_ARCHIVE_REFERENCE_CONFIRMED"
      : "ARCHIVE_REFERENCE_UNAVAILABLE";
  }).catch(() => "TELEGRAM_CONNECTION_OR_REFERENCE_UNAVAILABLE");
  provider = { at: Date.now(), result };
  return result;
}
export default async function Page() {
  const health = await readiness();
  const status = (await health.json()) as {
    status: string;
    reason?: string;
    release?: string;
  };
  const archive =
    productionOperationsEnabled() && status.status === "ready"
      ? await archiveReadiness()
      : "NOT_CHECKED";
  return (
    <main dir="rtl" style={{ padding: "3rem", maxWidth: 850, margin: "auto" }}>
      <h1>حالة تشغيل ASOOM WORLDS</h1>
      <p>
        حالة قاعدة البيانات: <strong>{status.status}</strong>
      </p>
      {status.reason && <p>التشخيص الآمن: {status.reason}</p>}
      {status.reason === "DATABASE_CONFIGURATION" && (
        <pre dir="ltr">
          {JSON.stringify(operationsConnectionShapes(process.env), null, 2)}
        </pre>
      )}
      <p>الإصدار: {status.release || "غير متاح"}</p>
      <p>الأرشيف الأصلي: {archive}</p>
      <p>
        هذا فحص قراءة فقط، لا ينشئ فواتير أو دفعات أو صورًا تجريبية، ولا يغيّر
        إعداد البوت.
      </p>
      <p>
        نجاح فحص الأرشيف يعني التحقق من هوية البوت وحل مرجع ملف قديم؛ إرسال ملف
        جديد لا يُعتمد إلا بعد تأكيد تليجرام أثناء الاستقبال.
      </p>
      <Link href="/">العودة إلى تسجيل الدخول الأصلي</Link>
    </main>
  );
}
