"use client";
import { useEffect, useState, useRef } from "react";
import type {
  supplierBatchCandidates,
  supplierBatchPreview,
} from "@/lib/operations/supplier-batch";
type Candidates = ReturnType<typeof supplierBatchCandidates>;
type Preview = ReturnType<typeof supplierBatchPreview>;
export default function SupplierBatch({
  production,
  reload,
}: {
  production: boolean;
  reload: () => Promise<void>;
}) {
  const [data, setData] = useState<Candidates | null>(null),
    [currency, setCurrency] = useState("SAR"),
    [selected, setSelected] = useState<string[]>([]),
    [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const proposal = useRef<Record<string, unknown> | null>(null),
    csrf = useRef("");
  async function api<T>(path: string, input?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (production) {
      const { supabase } = await import("@/lib/supabase");
      const token = (await supabase?.auth.getSession())?.data.session
        ?.access_token;
      if (!token) throw Error("يرجى تسجيل الدخول");
      headers.Authorization = `Bearer ${token}`;
    } else headers["X-ASOOM-CSRF"] = csrf.current;
    const r = await fetch("/api/operations/" + path, {
      method: input ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers,
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
    const p = await r.json();
    if (!r.ok) {
      const messages: Record<string, string> = {
        STALE_REVISION:
          "تغيرت البيانات منذ فتح الشاشة. حدّثي الطلبات المؤهلة ثم أعيدي مراجعة التوزيع.",
        REFERENCE_REUSED:
          "مرجع فاتورة المورد مستخدم بالفعل؛ راجعي سجل التكلفة قبل محاولة جديدة.",
        SUPPLIER_INVOICE_MISMATCH:
          "إجمالي البنود ناقص الكوبون لا يطابق إجمالي فاتورة المورد. راجعي المبالغ دون تقريب يدوي.",
        ORDER_NOT_READY:
          "أحد الطلبات لم يعد مؤهلًا؛ حدّثي قائمة الطلبات ثم راجعيها.",
      };
      throw Error(
        messages[p.error] ||
          "تعذر التأكيد؛ راجعي الحقول والإجماليات والصلاحية. لا تعيدي الحفظ بمرجع جديد قبل مراجعة السجل.",
      );
    }
    return p;
  }
  async function load() {
    if (!production)
      csrf.current = (await api<{ csrf: string }>("workspace")).csrf;
    setData(await api("supplier-batch"));
  }
  useEffect(() => {
    load().catch((e) => setMessage(e.message));
  }, [production]);
  const visible = data?.orders.filter((o) => o.currency === currency) || [];
  return (
    <section
      className="panel purchase-helper"
      aria-label="فاتورة المورد المجمعة"
    >
      <h2>فاتورة مورد لعدة عميلات</h2>
      <p>
        للطلبات المعتمدة المكتملة الشراء فقط، بعملة واحدة وتكلفة لم تُطابق من
        قبل. راجعي السعر الفعلي من حساب المورد. الكوبون داخلي ولا يغيّر فواتير
        العميلات.
      </p>
      {message && <p role="status">{message}</p>}
      <button
        type="button"
        className="btn secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMessage("");
          try {
            await load();
            setPreview(null);
            proposal.current = null;
            setSelected([]);
            setMessage(
              "تحدّثت الطلبات المؤهلة؛ أدخلي الفاتورة وراجعي التوزيع من جديد.",
            );
          } catch (e) {
            setMessage((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        تحديث الطلبات المؤهلة
      </button>
      {preview ? (
        <>
          <h3>راجعي توزيع الفاتورة {preview.reference}</h3>
          <p>{preview.rule}</p>
          {preview.summary.map((o) => (
            <article key={o.orderId} className="intake-reference">
              <b>#AS-{o.number}</b>
              <p>
                قبل الكوبون: {o.gross} · حصة الكوبون: {o.coupon}
              </p>
              <p>
                تكلفة مشتركة: {o.shared} · التكلفة النهائية: {o.cost}
              </p>
            </article>
          ))}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setMessage("");
              try {
                const saved = await api<{ confirmed: true; message: string }>(
                  "supplier-batch/confirm",
                  proposal.current,
                );
                if (saved.confirmed !== true)
                  throw Error("لم يؤكد الخادم الحفظ.");
                setMessage(saved.message);
                setPreview(null);
                proposal.current = null;
                setSelected([]);
                await reload();
                await load();
              } catch (e) {
                setMessage((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              <input type="checkbox" required disabled={busy} />
              راجعت فاتورة المورد الفعلية وتوزيع الكوبون والتكاليف، وأؤكد
              المطابقة يدويًا.
            </label>
            <div className="ops-actions">
              <button className="btn primary" disabled={busy}>
                اعتماد التوزيع وحفظ التكلفة
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  proposal.current = null;
                }}
              >
                العودة لتعديل البيانات
              </button>
            </div>
          </form>
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!data) return;
            setBusy(true);
            setMessage("");
            const fd = new FormData(e.currentTarget);
            try {
              const input = {
                revision: data.revision,
                currency,
                reference: String(fd.get("reference")),
                total: String(fd.get("total")),
                coupon: String(fd.get("coupon")),
                shared: String(fd.get("shared")),
                lines: visible
                  .filter((o) => selected.includes(o.orderId))
                  .flatMap((o) =>
                    o.lines.map((l) => ({
                      orderId: o.orderId,
                      lineId: l.lineId,
                      amount: String(fd.get(o.orderId + ":" + l.lineId) || ""),
                    })),
                  ),
                operationId: crypto.randomUUID(),
              };
              const result = await api<Preview>(
                "supplier-batch/preview",
                input,
              );
              proposal.current = input;
              setPreview(result);
            } catch (e) {
              setMessage((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy}>
            <label>
              عملة فاتورة المورد
              <select
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                  setSelected([]);
                }}
              >
                <option>SAR</option>
                <option>YER</option>
                <option>USD</option>
              </select>
            </label>
            {!visible.length && (
              <p>
                لا توجد طلبات مكتملة الشراء تنتظر مطابقة التكلفة بهذه العملة.
              </p>
            )}
            {visible.map((o) => (
              <article className="intake-reference" key={o.orderId}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.includes(o.orderId)}
                    onChange={(e) =>
                      setSelected((current) =>
                        e.target.checked
                          ? [...current, o.orderId]
                          : current.filter((id) => id !== o.orderId),
                      )
                    }
                  />
                  {o.customerName} · #AS-{o.number}
                </label>
                {selected.includes(o.orderId) &&
                  o.lines.map((l) => (
                    <label key={l.lineId}>
                      {l.name} · كمية {l.quantity} — إجمالي تكلفة البند قبل
                      كوبون المورد
                      <small>
                        {l.feeClass !== "product"
                          ? "رسم / خدمة؛ لا تُنسخ رسوم العميلة إلى التكلفة تلقائيًا. "
                          : ""}
                        المقاس: {l.size || "غير مسجل"} · اللون:{" "}
                        {l.color || "غير مسجل"} · SKU: {l.sku || "غير مسجل"}
                      </small>
                      <input
                        name={o.orderId + ":" + l.lineId}
                        required
                        inputMode="decimal"
                        placeholder="0.00"
                      />
                    </label>
                  ))}
              </article>
            ))}
            <label>
              رقم فاتورة المورد الفريد
              <input name="reference" maxLength={100} required />
            </label>
            <label>
              إجمالي فاتورة المورد بعد الكوبون، دون التكلفة المشتركة
              <input name="total" inputMode="decimal" required />
            </label>
            <label>
              الكوبون الفعلي بعملة الفاتورة
              <input
                name="coupon"
                defaultValue="0"
                inputMode="decimal"
                required
              />
            </label>
            <label>
              تكلفة مشتركة مثبتة مستقلة
              <input
                name="shared"
                defaultValue="0"
                inputMode="decimal"
                required
              />
            </label>
            <button className="btn primary" disabled={!selected.length}>
              مراجعة التوزيع قبل الاعتماد
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
