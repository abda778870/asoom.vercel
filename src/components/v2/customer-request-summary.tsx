"use client";
import React from "react";
import type { PortalDraftDto } from "@/lib/v2/portal-http";

const labels: Record<string, string> = {
  draft: "مسودة قيد التجهيز",
  submitted: "أُرسل للمراجعة",
  "in-review": "قيد المراجعة",
  "needs-info": "بانتظار استكمال البيانات",
  cancelled: "ملغي",
};

/** Receives only the existing customer-safe DTO, never staff AppData or supplier data. */
export default function CustomerRequestSummary({
  draft,
  unsaved,
}: {
  draft: PortalDraftDto;
  unsaved: boolean;
}) {
  return (
    <section className="customer-request-summary" aria-label="ملخص طلبك">
      <div>
        <span>حالة طلبك</span>
        <h2>{labels[draft.status] || "راجعي حالة الطلب أدناه"}</h2>
        <p>{draft.intake.name}</p>
      </div>
      <div className="customer-request-meta">
        <span>{draft.lines.length} بند</span>
        <span>
          {draft.intake.state === "open"
            ? "الاستقبال مفتوح"
            : "الاستقبال غير مفتوح"}
        </span>
        <span role="status">
          {unsaved
            ? "تعديلات لم يؤكد الخادم حفظها بعد"
            : "تعرضين النسخة المحمّلة من الخادم"}
        </span>
      </div>
      <details>
        <summary>كيف أتابع طلبي؟</summary>
        <ol>
          <li>راجعي اسم كل منتج والمقاس واللون والكمية والصور.</li>
          <li>احفظي المسودة وانتظري رسالة تأكيد الخادم.</li>
          <li>
            أرسلي الطلب للمراجعة عندما تكتمل البيانات؛ المسودة ليست فاتورة أو
            دفعة مؤكدة.
          </li>
        </ol>
        <p>
          هذه مساحة طلبك الخاص فقط. أغلقي الجلسة بعد الانتهاء على الأجهزة
          المشتركة، ولا تشاركي رابط الوصول أو رمز PIN.
        </p>
      </details>
    </section>
  );
}
