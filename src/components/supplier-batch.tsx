"use client";
import { useEffect, useState, useRef } from "react";
import { normalizeOrderSearch } from "@/lib/order-query";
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
  const [query, setQuery] = useState(""),
    [generation, setGeneration] = useState(0);
  const dirty = useRef(false);
  function clearDraft() {
    setSelected([]);
    setQuery("");
    setPreview(null);
    proposal.current = null;
    dirty.current = false;
    setGeneration((n) => n + 1);
  }
  function discardAllowed() {
    return (
      !dirty.current ||
      window.confirm(
        "سيتم مسح اختيارات الفاتورة والمبالغ غير المحفوظة. هل تريدين المتابعة؟",
      )
    );
  }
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
  const term = normalizeOrderSearch(query);
  const ids = new Set(selected);
  const chosen = visible.filter((o) => ids.has(o.orderId));
  const customers = new Map(chosen.map((o) => [o.orderId, o.customerName]));
  const matches = new Set(
    visible.filter((o) =>
      normalizeOrderSearch(o.customerName + " " + o.number).includes(term),
    ),
  );
  const choices = term
    ? visible.filter((o) => ids.has(o.orderId) || matches.has(o))
    : visible;
  return (
    <section
      className="panel purchase-helper supplier-review"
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
          if (!discardAllowed()) return;
          setBusy(true);
          setMessage("");
          try {
            await load();
            clearDraft();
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
      {preview && (
        <>
          <h3>
            راجعي توزيع الفاتورة <bdi>{preview.reference}</bdi>
          </h3>
          <div className="batch-count">
            عدد الطلبات {preview.summary.length} · العملة {currency}
          </div>
          <details>
            <summary>كيف وُزّع الكوبون والتكلفة المشتركة؟</summary>
            <p>{preview.rule}</p>
          </details>
          {preview.summary.map((o) => (
            <article key={o.orderId} className="intake-reference">
              <b>
                {customers.get(o.orderId)} · <bdi>#AS-{o.number}</bdi>
              </b>
              <div className="batch-breakdown">
                <p>
                  قبل الكوبون: <bdi>{o.gross}</bdi>
                </p>
                <p>
                  حصة الكوبون: <bdi>{o.coupon}</bdi>
                </p>
                <p>
                  تكلفة مشتركة: <bdi>{o.shared}</bdi>
                </p>
                <p>
                  التكلفة النهائية: <bdi>{o.cost}</bdi>
                </p>
              </div>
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
                setData(null);
                clearDraft();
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
                  setMessage("");
                  setPreview(null);
                  proposal.current = null;
                }}
              >
                العودة لتعديل البيانات
              </button>
            </div>
          </form>
        </>
      )}
      <form
        key={generation}
        hidden={!!preview}
        onInput={(e) => {
          const input = e.target as HTMLInputElement;
          if (input.tagName === "INPUT" && input.type !== "search")
            dirty.current = true;
        }}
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
                .filter((o) => ids.has(o.orderId))
                .flatMap((o) =>
                  o.lines.map((l) => ({
                    orderId: o.orderId,
                    lineId: l.lineId,
                    amount: String(fd.get(o.orderId + ":" + l.lineId) || ""),
                  })),
                ),
              operationId: crypto.randomUUID(),
            };
            const result = await api<Preview>("supplier-batch/preview", input);
            proposal.current = input;
            setPreview(result);
          } catch (e) {
            setMessage((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy || !!preview}>
          <legend>١ · اختيار طلبات الشراء</legend>
          <label>
            عملة فاتورة المورد
            <select
              value={currency}
              onChange={(e) => {
                if (!discardAllowed()) return;
                setCurrency(e.target.value);
                clearDraft();
                setMessage("");
              }}
            >
              <option>SAR</option>
              <option>YER</option>
              <option>USD</option>
            </select>
          </label>
          {!visible.length && (
            <p>لا توجد طلبات مكتملة الشراء تنتظر مطابقة التكلفة بهذه العملة.</p>
          )}
          {visible.length > 0 && (
            <>
              <label>
                بحث باسم العميلة أو رقم الطلب
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                />
              </label>
              <div className="batch-count" role="status">
                المحدّد {chosen.length} من {visible.length} · البنود{" "}
                {chosen.reduce((sum, o) => sum + o.lines.length, 0)}
                {term && (
                  <small>
                    {matches.size
                      ? "تبقى الطلبات المحددة ظاهرة أثناء البحث."
                      : "لا توجد نتائج مطابقة. احتفظنا باختياراتك."}
                  </small>
                )}
              </div>
            </>
          )}
          {choices.map((o) => (
            <article className="intake-reference" key={o.orderId}>
              <label>
                <input
                  type="checkbox"
                  checked={ids.has(o.orderId)}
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
              {ids.has(o.orderId) &&
                o.lines.map((l) => (
                  <label key={l.lineId}>
                    {l.name} · كمية {l.quantity} — إجمالي تكلفة البند قبل كوبون
                    المورد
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
        </fieldset>
        <fieldset disabled={busy || !!preview}>
          <legend>٢ · بيانات فاتورة المورد ({currency})</legend>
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
    </section>
  );
}
