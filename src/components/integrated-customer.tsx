"use client";
import { flushSync } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { BoutiqueHeader } from "./invoice-sheet";
import { Brand } from "./ui";
import { statusLabel, type Status } from "@/lib/domain";
interface RequestView {
  answers?: { id: string; question: string; answer: string }[];
  number: number;
  status: Status;
  customerName: string;
  product: string;
  quantity: number;
  total: string;
  paidAmount?: string;
  remainingAmount?: string;
  wallet?: string;
  discount?: string;
  invoiceApproved: boolean;
  csrf: string;
  lines: {
    name: string;
    quantity: number;
    total: string;
    discount?: string;
    imageUrl?: string;
    size?: string;
    color?: string;
  }[];
  payments: { amount: number; currency: string; at: string }[];
  transfers: {
    reference: string;
    state: string;
    amount: string;
    imageUrl?: string;
  }[];
  parcels: {
    quantity: number;
    delivered: number;
    stage: string;
    carrier?: string;
    tracking?: string;
  }[];
  returns: { quantity: number; state: string; amount: string }[];
}
export default function IntegratedCustomer() {
  const [section, setSection] = useState("bill");
  function show(id: string) {
    flushSync(() => setSection(id));
    document.getElementById(id)?.focus({ preventScroll: true });
    document
      .querySelector(".customer-jumps")
      ?.scrollIntoView({ block: "start" });
  }
  const [data, setData] = useState<RequestView | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const proofUpload = useRef<{
    file: File;
    id: string;
    confirmed: boolean;
  } | null>(null);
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
        "Content-Type":
          body instanceof File
            ? "application/octet-stream"
            : "application/json",
        "X-ASOOM-CSRF": csrf.current,
      },
      ...(body === undefined
        ? {}
        : { body: body instanceof File ? body : JSON.stringify(body) }),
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
  const activeNumber = data?.number;
  useEffect(() => {
    if (!activeNumber || busy) return;
    let active = true,
      reading = false;
    async function refresh() {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const next = await api<RequestView>("request");
        if (active && next.number === activeNumber) {
          csrf.current = next.csrf;
          setData(next);
        }
      } catch {
        /* Never discard the current form on a failed refresh. */
      } finally {
        reading = false;
      }
    }
    const timer = setInterval(refresh, 45000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activeNumber, busy]);
  return (
    <main
      className="customer-portal"
      style={{ maxWidth: 850, margin: "0 auto", padding: 20 }}
    >
      <header>
        <Brand />
        <p>تابعي طلبك ومدفوعاتك والشحن.</p>
      </header>
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">جارٍ التحديث…</p>}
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
                  setMessage("أُغلقت جلسة الطلب.");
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
              <p aria-live="polite">
                {statusLabel[data.status]} ·{" "}
                {data.invoiceApproved ? "فاتورة معتمدة" : "قيد المراجعة"}
              </p>
            </div>
            <div className="customer-request-meta">
              <span>الإجمالي: {data.total}</span>
              <span>{data.quantity} قطعة</span>
              {data.wallet && (
                <span>رصيد محفظتك بعملة الطلب: {data.wallet}</span>
              )}
            </div>
            <p>لا تشاركي رابط طلبك.</p>
          </section>
          <nav className="customer-jumps" aria-label="أقسام طلبك">
            {[
              ["bill", "الفاتورة"],
              ["balance", "المدفوعات"],
              ["proof", "إثبات حوالة"],
              ["parcels", "الشحن"],
              ["returns", "المرتجعات"],
              ["help", "الأسئلة"],
            ].map(([id, title]) => (
              <button
                type="button"
                key={id}
                aria-pressed={section === id}
                aria-controls={id}
                onClick={() => show(id)}
              >
                {title}
              </button>
            ))}
          </nav>
          {section !== "bill" && (
            <button className="back-link" onClick={() => show("bill")}>
              رجوع إلى الفاتورة
            </button>
          )}
          <section
            hidden={section !== "bill"}
            className="customer-request-summary invoice-sheet boutique-invoice"
            id="bill"
            tabIndex={-1}
          >
            <BoutiqueHeader title="فاتورتك وبنودك" />
            {data.lines.map((line, index) => (
              <article key={index}>
                {line.imageUrl && (
                  <img
                    src={line.imageUrl}
                    alt={line.name}
                    loading="lazy"
                    style={{
                      width: 160,
                      maxWidth: "100%",
                      height: 180,
                      objectFit: "contain",
                    }}
                  />
                )}
                <h3>{line.name}</h3>
                {(line.size || line.color) && (
                  <p>
                    المقاس: {line.size || "غير محدد"} · اللون:{" "}
                    {line.color || "غير محدد"}
                  </p>
                )}
                {line.discount && <p>الخصم: {line.discount}</p>}
                <p>
                  الكمية {line.quantity} · {line.total}
                </p>
              </article>
            ))}
            <p>إجمالي الخصم: {data.discount || "لا خصم مثبت"}</p>
            <p className="bill-balance">
              المدفوع: {data.paidAmount} · المتبقي: {data.remainingAmount}
            </p>
            <button onClick={() => window.print()}>طباعة أو حفظ PDF</button>
          </section>
          <section
            className="customer-request-summary"
            tabIndex={-1}
            hidden={section !== "balance"}
            id="balance"
          >
            <h2>التحصيل والمحفظة</h2>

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
                {t.imageUrl && (
                  <a href={t.imageUrl} target="_blank" rel="noreferrer">
                    {" "}
                    · مشاهدة صورة الإثبات الخاصة
                  </a>
                )}
              </p>
            ))}
          </section>
          <section
            className="customer-request-summary"
            tabIndex={-1}
            hidden={section !== "proof"}
            id="proof"
          >
            <h2>إرسال إثبات حوالة للمراجعة</h2>
            <p>نؤكد الدفع بعد مراجعة الحوالة.</p>
            <form
              className="ops-action-form"
              onSubmit={async (event) => {
                event.preventDefault();
                if (busy) return;
                const form = event.currentTarget;
                const formData = new FormData(form);
                formData.delete("proofImage");
                const values = Object.fromEntries(formData);
                const fingerprint = JSON.stringify({
                  ...values,
                  proofImageId: proofUpload.current?.id,
                });
                if (pending.current?.fingerprint !== fingerprint)
                  pending.current = {
                    fingerprint,
                    operationId: crypto.randomUUID(),
                  };
                setBusy(true);
                setMessage("");
                try {
                  const upload = proofUpload.current;
                  if (upload && !upload.confirmed) {
                    const saved = await api<{
                      confirmed: boolean;
                      imageId: string;
                    }>("proof-image/" + upload.id, "POST", upload.file);
                    if (saved.confirmed !== true || saved.imageId !== upload.id)
                      throw Error("لم يؤكد الخادم حفظ الصورة الخاصة.");
                    upload.confirmed = true;
                  }
                  const result = await api<{
                    confirmed: true;
                    message: string;
                  }>("proof", "POST", {
                    ...values,
                    ...(upload ? { proofImageId: upload.id } : {}),
                    operationId: pending.current.operationId,
                  });
                  setMessage(result.message);
                  pending.current = null;
                  proofUpload.current = null;
                  form.reset();
                  show("balance");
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
                <label>
                  صورة الحوالة (اختيارية، JPG / PNG / WebP، حتى 2MB)
                  <input
                    type="file"
                    name="proofImage"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file && file.size > 2 * 1024 * 1024) {
                        setMessage(
                          "الصورة أكبر من 2MB؛ اختاري نسخة أصغر واضحة.",
                        );
                        e.currentTarget.value = "";
                        proofUpload.current = null;
                        return;
                      }
                      proofUpload.current = file
                        ? { file, id: crypto.randomUUID(), confirmed: false }
                        : null;
                    }}
                  />
                </label>
                <p>
                  تظل الصورة خاصة بطلبك وبالإدارة المخولة. حفظ الصورة لا يعتمد
                  أي دفعة؛ تُحفظ مراجع الأرشيف بعد تأكيده فقط.
                </p>
                <button type="submit">إرسال للمراجعة</button>
              </fieldset>
            </form>
          </section>
          <section
            className="customer-request-summary"
            tabIndex={-1}
            hidden={section !== "parcels"}
            id="parcels"
          >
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
                  {p.carrier && <> · الناقل: {p.carrier}</>}
                  {p.tracking && <> · رقم التتبع: {p.tracking}</>}
                </p>
              ))
            ) : (
              <p>لم تُسجل طرود لهذا الطلب بعد.</p>
            )}
          </section>
          <section
            className="customer-request-summary"
            tabIndex={-1}
            hidden={section !== "returns"}
            id="returns"
          >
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
          <section
            hidden={section !== "help"}
            id="help"
            tabIndex={-1}
            className="customer-request-summary"
            aria-label="مساعد حالة طلبك"
          >
            <h2>اسألي عن طلبك</h2>
            <p>
              إجابات تلقائية من سجلك الحالي فقط، وليست وعودًا من المورد. حدّثي
              طلبك لقراءة آخر حالة.
            </p>
            {!data.answers?.length && (
              <p>لا توجد إجابات إضافية لهذا الطلب حاليًا.</p>
            )}
            {data.answers?.map((a) => (
              <details key={a.id}>
                <summary>{a.question}</summary>
                <p>{a.answer}</p>
              </details>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
