"use client";
import { useEffect, useState } from "react";

/** Read-only rescue of older browser records. Never loads them as the active workspace. */
export default function LegacyLocalRecovery() {
  const [available, setAvailable] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    try {
      setAvailable(
        ["asoom-sales-v2", "asoom-demo-v1"].some(
          (key) => localStorage.getItem(key) !== null,
        ),
      );
    } catch {
      setMessage(
        "تعذر فحص بيانات المتصفح السابقة؛ لم نغيّرها. اسمحي بالوصول للتخزين لتنزيل نسخة إن كانت موجودة.",
      );
    }
  }, []);
  if (!available && !message) return null;
  return (
    <aside className="info-banner small legacy-recovery">
      <div>
        <h4>بيانات متصفح من إصدار سابق</h4>
        <p>
          ليست مساحة العمل الحالية، ولم تُنقل تلقائياً إلى Supabase. لم نحذفها أو
          نكتب فوقها. نزّلي نسخة للاحتفاظ بها؛ هذا الملف ليس نسخة استرجاع سحابية
          قابلة للاستيراد من الواجهة.
        </p>
        {available && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              try {
                const records: Record<string, string> = {};
                for (const key of ["asoom-sales-v2", "asoom-demo-v1"]) {
                  const raw = localStorage.getItem(key);
                  if (raw !== null) records[key] = raw;
                }
                if (!Object.keys(records).length) throw new Error();
                const url = URL.createObjectURL(
                  new Blob(
                    [
                      JSON.stringify(
                        {
                          format: "ASOOM-LEGACY-BROWSER-RESCUE",
                          version: 1,
                          records,
                        },
                        null,
                        2,
                      ),
                    ],
                    { type: "application/json" },
                  ),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = "asoom-legacy-browser-records.json";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                setMessage(
                  "تم طلب تنزيل النسخة؛ تأكدي من حفظ الملف بمكان خاص، فهو غير مشفّر. لم تُنقل البيانات إلى القاعدة.",
                );
              } catch {
                setMessage("تعذر تنزيل النسخة؛ لا تمسحي بيانات المتصفح.");
              }
            }}
          >
            تنزيل بيانات المتصفح السابقة
          </button>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </aside>
  );
}
