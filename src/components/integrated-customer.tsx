"use client";
import { useEffect, useRef, useState } from "react";
import { Brand } from "./ui";
import { statusLabel, type Status } from "@/lib/domain";
interface RequestView {
  number: number;
  status: Status;
  customerName: string;
  product: string;
  quantity: number;
  total: string;
  invoiceApproved: boolean;
  csrf: string;
  lines: { name: string; quantity: number; total: string }[];
  payments: { amount: number; currency: string; at: string }[];
  transfers: { reference: string; state: string; amount: string }[];
  parcels: { quantity: number; delivered: number; stage: string }[];
  returns: { quantity: number; state: string; amount: string }[];
}
export default function IntegratedCustomer() {
  const [data, setData] = useState<RequestView | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const started = useRef(false),
    csrf = useRef(""),
    pending = useRef<{ fingerprint: string; operationId: string } | null>(null);
  async function api<T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    const response = await fetch("/api/operations/customer/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-ASOOM-CSRF": csrf.current,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "تعذر تأكيد العملية.");
    return result;
  }
  async function load() {
    const result = await api<RequestView>("request");
    csrf.current = result.csrf;
    setData(result);
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    history.replaceState(null, "", location.pathname);
    setBusy(true);
    (async () => {
      if (token) {
        const result = await api<{ csrf: string }>("exchange", "POST", {
          token,
        });
        csrf.current = result.csrf;
      }
      await load();
    })()
      .catch(() =>
        setMessage(
          "افتحي رابط طلبك الخاص. قد تنتهي صلاحية الرابط أو الجلسة؛ اطلبي رابطًا جديدًا من الإدارة.",
        ),
      )
      .finally(() => setBusy(false));
  }, []);
  return (
    <main
      className="customer-portal"
      style={{ maxWidth: 850, margin: "0 auto", padding: 20 }}
    >
      <header>
        <Brand />
        <p>
          مساحتك الخاصة — معاينة تكامل معزولة، دون بيانات أو مدفوعات حقيقية.
        </p>
      </header>
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">بانتظار تأكيد الخادم…</p>}
      {data && (
        <>
          <aside>
            <button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                load()
                  .catch(() =>
                    setMessage("تعذر تحديث الطلب؛ قد تكون الجلسة انتهت."),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              تحديث طلبي
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api("logout", "POST", {});
                  setData(null);
                  setMessage("أغلقت جلسة طلبك على الخادم.");
                } catch {
                  setMessage("تعذر تأكيد إغلاق الجلسة.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              إغلاق الجلسة
            </button>
          </aside>
          <section className="customer-request-summary">
            <div>
              <span>طلبك الخاص</span>
              <h1 dir="ltr">#AS-{data.number}</h1>
              <h2>{data.customerName}</h2>
              <p>
                {statusLabel[data.status]} ·{" "}
                {data.invoiceApproved ? "فاتورة معتمدة" : "قيد المراجعة"}
              </p>
            </div>
            <div className="customer-request-meta">
              <span>الإجمالي: {data.total}</span>
              <span>{data.quantity} قطعة</span>
            </div>
            <p>
              هذه بيانات هذا الطلب فقط. لا تشاركي الرابط، وأغلقي الجلسة على
              الجهاز المشترك.
            </p>
          </section>
          <section className="customer-request-summary">
            <h2>فاتورتك وبنودك</h2>
            {data.lines.map((line, index) => (
              <article key={index}>
                <h3>{line.name}</h3>
                <p>
                  الكمية {line.quantity} · {line.total}
                </p>
              </article>
            ))}
            <button onClick={() => window.print()}>طباعة ملخص طلبك</button>
          </section>
          <section className="customer-request-summary">
            <h2>التحصيل والمراجعة</h2>
            {data.payments.length ? (
              data.payments.map((p, index) => (
                <p key={index}>
                  دفعة مؤكدة: {p.amount} {p.currency} ·{" "}
                  {new Date(p.at).toLocaleDateString("ar")}
                </p>
              ))
            ) : (
              <p>لا توجد دفعات مؤكدة.</p>
            )}
            {data.transfers.map((t, index) => (
              <p key={index}>
                مرجع {t.reference} · {t.amount} ·{" "}
                {t.state === "approved" ? "معتمد" : "بانتظار مراجعة الإدارة"}
              </p>
            ))}
          </section>
          <section className="customer-request-summary">
            <h2>إرسال مرجع حوالة للمراجعة</h2>
            <p>
              هذا إثبات بيانات فقط وليس دفعة معتمدة، ولا يغيّر حالة التحصيل
              تلقائيًا.
            </p>
            <form
              className="ops-action-form"
              onSubmit={async (event) => {
                event.preventDefault();
                if (busy) return;
                const values = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                const fingerprint = JSON.stringify(values);
                if (pending.current?.fingerprint !== fingerprint)
                  pending.current = {
                    fingerprint,
                    operationId: crypto.randomUUID(),
                  };
                setBusy(true);
                setMessage("");
                try {
                  const result = await api<{
                    confirmed: true;
                    message: string;
                  }>("proof", "POST", {
                    ...values,
                    operationId: pending.current.operationId,
                  });
                  setMessage(result.message);
                  pending.current = null;
                  await load();
                } catch (error) {
                  setMessage(
                    error instanceof Error
                      ? error.message
                      : "لم يصل تأكيد نهائي؛ راجعي السجل قبل المحاولة من جديد.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <fieldset disabled={busy || !data.invoiceApproved}>
                <label>
                  مزود الحوالة
                  <input name="provider" required maxLength={200} />
                </label>
                <label>
                  حساب الاستلام
                  <input name="account" required maxLength={200} />
                </label>
                <label>
                  مرجع الحوالة
                  <input name="reference" required maxLength={200} />
                </label>
                <label>
                  المبلغ بعملة الفاتورة
                  <input
                    name="amount"
                    inputMode="decimal"
                    required
                    pattern="[0-9]+(\.[0-9]+)?"
                  />
                </label>
                <button type="submit">إرسال للمراجعة</button>
              </fieldset>
            </form>
          </section>
          <section className="customer-request-summary">
            <h2>الشحن والتسليم</h2>
            {data.parcels.length ? (
              data.parcels.map((p, index) => (
                <p key={index}>
                  طرد {index + 1} · {p.quantity} قطعة · مسلم {p.delivered} ·{" "}
                  {p.stage === "delivered"
                    ? "تم التسليم"
                    : p.stage === "in-parcel"
                      ? "معبأ وفي المتابعة"
                      : "قيد التجهيز"}
                </p>
              ))
            ) : (
              <p>لم تُسجل طرود لهذا الطلب بعد.</p>
            )}
          </section>
          <section className="customer-request-summary">
            <h2>متابعة المرتجعات</h2>
            {data.returns.length ? (
              data.returns.map((r, index) => (
                <p key={index}>
                  {r.quantity} قطعة · {r.amount} ·{" "}
                  {r.state === "settled"
                    ? "وُثق الرد المالي"
                    : r.state === "approved"
                      ? "معتمد، بانتظار الرد"
                      : "قيد المراجعة"}
                </p>
              ))
            ) : (
              <p>لا توجد مرتجعات مسجلة.</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
