"use client";
import { useEffect, useState } from "react";
import type { businessOverview } from "@/lib/operations/business-overview";
import CopyShare from "./copy-share";
type Overview = ReturnType<typeof businessOverview>;
export default function AdvisorOverview({
  production,
}: {
  production: boolean;
}) {
  const [limit, setLimit] = useState(5);
  const [data, setData] = useState<Overview | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function load(params = "") {
    setBusy(true);
    setError("");
    try {
      let headers: Record<string, string> = {};
      if (production) {
        const { supabase } = await import("@/lib/supabase");
        const token = (await supabase?.auth.getSession())?.data.session
          ?.access_token;
        if (!token) throw Error("يرجى تسجيل الدخول");
        headers = { Authorization: `Bearer ${token}` };
      }
      const r = await fetch("/api/operations/business-overview" + params, {
        headers,
        cache: "no-store",
        credentials: "same-origin",
      });
      const p = await r.json();
      if (!r.ok) throw Error(p.error || "تعذر قراءة بيانات المستشار.");
      setLimit(5);
      setData(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, [production]);
  return (
    <section
      className="panel purchase-helper"
      aria-label="ملخص المستشار اليومي"
    >
      <h2>نظرة النشاط والمهام التالية</h2>
      <form
        className="ops-actions"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          void load(
            "?" +
              new URLSearchParams({
                from: String(fd.get("from")),
                to: String(fd.get("to")),
              }),
          );
        }}
        key={data?.period.from + "-" + data?.period.to}
      >
        <label>
          طلبات أُنشئت من
          <input
            type="date"
            name="from"
            required
            defaultValue={data?.period.from}
          />
        </label>
        <label>
          إلى
          <input
            type="date"
            name="to"
            required
            defaultValue={data?.period.to}
          />
        </label>
        <button className="btn secondary" disabled={busy}>
          قراءة ومقارنة الفترة
        </button>
      </form>
      {busy && <p role="status">قراءة الحقائق المسجلة…</p>}
      {error && <p role="alert">{error}</p>}
      {data && !error && !busy && (
        <>
          <section className="advisor-inbox">
            {" "}
            <h3>ما الذي يحتاج مراجعة؟ ({data.alerts.length})</h3>
            {!data.alerts.length && (
              <p>
                لا تنبيهات ضمن الطلبات المحددة؛ هذا لا يضمن غياب مشاكل خارج
                النطاق.
              </p>
            )}
            {data.alerts.slice(0, limit).map((a, i) => (
              <article className="intake-reference" key={a.orderId + ":" + i}>
                <b>#AS-{a.number}</b>
                <p>{a.reason}</p>
                <a
                  className="btn secondary"
                  href={
                    "/?workspace=" +
                    encodeURIComponent(
                      a.destination === "transfers" ? "wallets" : a.destination,
                    ) +
                    (a.destination === "transfers" ? "&task=transfers" : "") +
                    "&order=" +
                    encodeURIComponent(a.orderId)
                  }
                >
                  فتح الطلب للمراجعة
                </a>
              </article>
            ))}
            {data.alerts.length > limit && (
              <button
                className="btn secondary"
                onClick={() => setLimit((n) => n + 5)}
              >
                عرض المزيد من التنبيهات ({data.alerts.length - limit})
              </button>
            )}
          </section>
          <details>
            <summary>كيف تُحسب المؤشرات؟</summary>
            <p className="ops-note">{data.note}</p>
          </details>
          <p>
            المقارنة مع{" "}
            <bdi>
              {data.previous.from} — {data.previous.to}
            </bdi>
            ، بنفس عدد الأيام.
          </p>
          <div className="operations-destinations">
            {data.totals.map((r) => (
              <article className="intake-reference" key={r.currency}>
                <h3>
                  {r.currency} · {r.orders} طلبًا
                </h3>
                <p>صافي فواتير معتمدة: {r.approved}</p>
                <p>تحصيل موثق: {r.collected}</p>
                <p>إيراد مسلم: {r.delivered}</p>
                <p>ردود موثقة: {r.refunds}</p>
                <p>هامش الجزء المكتمل معلوم التكلفة: {r.knownMargin}</p>
                <p>طلبات غير مكتملة الهامش: {r.incompleteMargin} — ليست صفراً</p>
                <p>إيراد طلبات الفترة السابقة المسلم: {r.previousDelivered}</p>
                <p>الفرق الوصفي: {r.delta}</p>
              </article>
            ))}
          </div>
          {!data.totals.length && (
            <p>لا توجد طلبات في الفترتين. اختاري فترة أخرى.</p>
          )}
          <h3>جودة البيانات قبل القرار</h3>
          <p>
            تكلفة مجهولة: {data.quality.counts.unknownCost} · سجلات لم تعتمد:{" "}
            {data.quality.counts.unreconciled} · قديم غير موسوم:{" "}
            {data.quality.counts.legacyUntagged}
          </p>
          <details>
            <summary>توصيات عملية مفسرة — لا تنفيذ مالي تلقائي</summary>
            {data.recommendations?.map((r) => (
              <article className="intake-reference" key={r.id}>
                <h4>{r.title}</h4>
                <small>{r.scope}</small>
                <p>السبب: {r.reason}</p>
                <p>الإجراء المقترح: {r.action}</p>
                <a className="btn secondary" href={r.href}>
                  فتح المساحة المناسبة للمراجعة
                </a>
              </article>
            ))}
            {!data.recommendations?.length && (
              <p>
                لا توجد بيانات كافية لتوصيات إضافية ضمن الفترة. أكملي جودة
                البيانات أولًا.
              </p>
            )}
          </details>
          <h3>عميلات بإيراد مسلم موثق</h3>
          {data.topCustomers.map((c, i) => (
            <p key={i}>
              {c.name}: {c.revenue}
            </p>
          ))}
          <CopyShare
            label="نسخ ملخص التقرير"
            text={[
              data.report.title,
              `${data.period.from} — ${data.period.to}`,
              data.note,
              ...data.totals.map(
                (r) =>
                  `${r.currency}: إيراد مسلم ${r.delivered}؛ تحصيل ${r.collected}؛ ردود ${r.refunds}؛ هامش مكتمل ${r.knownMargin}؛ طلبات ناقصة الهامش ${r.incompleteMargin}`,
              ),
            ].join("\n")}
          />
        </>
      )}
    </section>
  );
}
