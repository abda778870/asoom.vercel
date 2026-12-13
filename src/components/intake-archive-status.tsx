"use client";
import { useState } from "react";
import { smartApi } from "@/lib/intake/admin-api";
export default function IntakeArchiveStatus({
  production,
}: {
  production: boolean;
}) {
  const [open, setOpen] = useState(false),
    [pending, setPending] = useState<number>(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function load() {
    const r = await smartApi<{ pending: number }>(
      production,
      "intake/admin/archive-queue",
    );
    setPending(r.pending);
  }
  return (
    <details
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open)
          void load().catch((e) => setMessage(e.message));
      }}
    >
      <summary>متابعة أرشفة الصور المؤقتة في Telegram</summary>
      {open && (
        <>
          <p>
            صور جاهزة تنتظر اكتمال الأرشفة: {pending ?? "…"}. تشمل الصور غير
            المسعرة والطلبات التي لم تُستكمل. تُحذف النسخ المؤقتة فقط بعد تأكيد
            الأصل ونسخة العرض، وتظل مراجعها في Supabase.
          </p>
          <p>
            تعيد مهمة الأرشفة الأصلية المحاولة تدريجيًا. يعالج الزر صورة مستحقة
            واحدة؛ عند الفشل تُحفظ البايتات وتؤجل المحاولة ساعة لحماية الخدمة.
          </p>
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await smartApi<{
                  processed: number;
                  confirmed: number;
                  isolated?: boolean;
                }>(production, "intake/admin/archive-queue", "POST", {});
                await load();
                setMessage(
                  r.isolated
                    ? "معاينة معزولة؛ لم نرسل ملفًا إلى Telegram."
                    : `عولجت ${r.processed} · أرشفة مؤكدة ${r.confirmed}. لا نحذف صورة غير مؤكدة.`,
                );
              } catch (e) {
                setMessage((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            معالجة صورة مستحقة الآن
          </button>
          <p role="status">{message}</p>
        </>
      )}
    </details>
  );
}
