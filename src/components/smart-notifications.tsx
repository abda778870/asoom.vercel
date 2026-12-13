"use client";
import { useEffect, useState } from "react";
import { smartApi } from "@/lib/intake/admin-api";
type Settings = {
  config: { body: { enabled: boolean } };
  events: {
    id: string;
    state: string;
    message_id: number | null;
    created_at: string;
  }[];
};
export default function SmartNotifications({
  production,
}: {
  production: boolean;
}) {
  const [data, setData] = useState<Settings>(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function load() {
    setData(await smartApi(production, "notifications/settings"));
  }
  useEffect(() => {
    void load().catch((e) => setMessage(e.message));
  }, [production]);
  return (
    <section className="panel purchase-helper">
      <h2>تنبيهات التشغيل في Telegram الأصلي</h2>
      <p>
        ترسل تحديثات الحالة والفاتورة والتحصيل والإثباتات والشحن إلى محادثة
        الأرشيف الأصلية للإدارة. لا تغير البوت ولا ترسل تسويقًا أو رسائل واتساب
        تلقائية. التفعيل يبدأ من الآن دون إغراق المحادثة بالسجل القديم.
      </p>
      <p>الحالة: {data?.config.body.enabled ? "مفعّلة" : "متوقفة افتراضيًا"}</p>
      <button
        className="btn primary"
        disabled={busy || !data}
        onClick={async () => {
          setBusy(true);
          try {
            await smartApi(production, "notifications/settings", "POST", {
              enabled: !data!.config.body.enabled,
            });
            await load();
            setMessage("حُفظ اختيار الإدارة؛ لا إرسال قبل التفعيل.");
          } catch (e) {
            setMessage((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {data?.config.body.enabled
          ? "إيقاف التنبيهات"
          : "تفعيل تنبيهات الإدارة من الآن"}
      </button>
      <button
        className="btn secondary"
        disabled={busy || !data?.config.body.enabled}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await smartApi<{ queued: number; sent: number }>(
              production,
              "notifications/tick",
              "POST",
              {},
            );
            await load();
            setMessage(
              `تنبيهات جديدة ${r.queued} · إرسال مؤكد ${r.sent}. الإرسال محدود برسالة واحدة لكل معالجة.`,
            );
          } catch (e) {
            setMessage((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        فحص التحديثات ومعالجة رسالة مستحقة الآن
      </button>
      <p>
        تعمل المعالجة أيضًا عبر مهمة الأرشفة اليومية الأصلية عند توفر إعدادها.
        ليست خدمة فورية مضمونة. الحالة غير المؤكدة لا تُعاد آليًا حتى لا تتكرر
        رسالة ربما وصلت.
      </p>
      <details>
        <summary>سجل آخر 30 تنبيهًا</summary>
        {data?.events.map((e) => (
          <p key={e.id}>
            {new Date(e.created_at).toLocaleString("ar")} ·{" "}
            {
              (
                {
                  pending: "بانتظار الإرسال",
                  sending: "بدأ الإرسال — لا نؤكد وصوله",
                  sent: "أكد Telegram الإرسال",
                  uncertain: "النتيجة غير مؤكدة — لا إعادة تلقائية",
                  cancelled: "أُلغي عند إيقاف التنبيهات",
                } as Record<string, string>
              )[e.state]
            }
            {e.message_id ? ` · مرجع ${e.message_id}` : ""}
          </p>
        ))}
      </details>
      <p role="status">{message}</p>
    </section>
  );
}
