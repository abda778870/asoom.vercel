"use client";
import { useEffect, useState } from "react";
import { ImagePlus, Link2, ScanText, CheckCircle2 } from "lucide-react";
import { productIdentity, type ProductAttributes } from "@/lib/intake/product";
export type IntakeCard = Partial<ProductAttributes> & {
  id: string;
  cartUrl?: string;
  file?: File;
  url: string;
  note: string;
  quantity: number;
  imageUrl?: string;
  revision?: number;
  status?: string;
};
export default function IntakeProductCard({
  onAnother,
  onPhoto,
  csrf,
  item,
  index,
  disabled,
  onChange,
  onRemove,
  onRead,
  reading,
  saved,
  onRemoveLabel = "حذف من المسودة",
}: {
  onAnother?: (value: string) => void;
  onPhoto?: (file: File) => void;
  csrf?: string;
  item: IntakeCard;
  index: number;
  disabled?: boolean;
  onChange: (value: IntakeCard) => void;
  onRemove?: () => void;
  onRemoveLabel?: string;
  onRead?: () => void;
  reading?: boolean;
  saved?: boolean;
}) {
  const [preview, setPreview] = useState(""),
    [advanced, setAdvanced] = useState(false);
  useEffect(() => {
    if (!item.file) return;
    const u = URL.createObjectURL(item.file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [item.file]);
  const identity = productIdentity(item.url);
  const field = (key: keyof IntakeCard, value: string | number) =>
    onChange({ ...item, [key]: value });
  return (
    <article className="intake-product-card" aria-label={`المنتج ${index + 1}`}>
      <div className="intake-product-image">
        {preview || item.imageUrl ? (
          <img
            src={preview || item.imageUrl}
            alt={`صورة المنتج ${index + 1}`}
            loading="lazy"
          />
        ) : (
          <ImagePlus size={36} />
        )}
      </div>
      <div className="intake-product-fields">
        <header className="intake-card-heading">
          <h3>المنتج {index + 1}</h3>
          {saved ? (
            <span className="intake-saved">
              <CheckCircle2 size={15} /> محفوظ
            </span>
          ) : (
            <small>{item.status || "مسودة على هذا الجهاز"}</small>
          )}
        </header>
        {item.cartUrl && (
          <div className="shared-basket">
            <strong>سلة شي إن المشتركة</strong>
            <small>
              يمكنك حفظ الرابط كما هو. لإدخال التفاصيل بنفسك، أضيفي بطاقة لكل
              قطعة.
            </small>
            {onPhoto && !item.file && (
              <label>
                صورة هذه القطعة لقراءة السعر
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={disabled}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onPhoto(f);
                  }}
                />
              </label>
            )}
            {onAnother && (
              <button
                type="button"
                disabled={disabled}
                className="btn secondary"
                onClick={() => onAnother(item.cartUrl!)}
              >
                منتج آخر من السلة
              </button>
            )}
          </div>
        )}
        <label>
          اسم المنتج{" "}
          <input
            value={item.name || ""}
            maxLength={160}
            disabled={disabled}
            onChange={(e) => field("name", e.target.value)}
            placeholder={
              item.cartUrl
                ? "اختياري عند إرسال السلة كاملة"
                : "اختياري — مثل فستان صيفي"
            }
          />
        </label>
        <div className="intake-variants">
          <label>
            المقاس{" "}
            <input
              value={item.size || ""}
              maxLength={80}
              placeholder="M أو 38"
              disabled={disabled}
              onChange={(e) => field("size", e.target.value)}
            />
          </label>
          <label>
            اللون{" "}
            <input
              value={item.color || ""}
              maxLength={80}
              placeholder="مثل أسود"
              disabled={disabled}
              onChange={(e) => field("color", e.target.value)}
            />
          </label>
          <label>
            الكمية{" "}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={1000000}
              value={item.quantity}
              disabled={disabled}
              onChange={(e) => field("quantity", Number(e.target.value))}
            />
          </label>
        </div>
        <label>
          <span>
            <Link2 size={14} /> رابط هذا المنتج
          </span>
          <input
            dir="ltr"
            type="url"
            value={item.url}
            maxLength={3000}
            disabled={disabled}
            placeholder="https://…"
            onChange={(e) => field("url", e.target.value)}
          />
        </label>
        {identity?.supplier === "SHEIN" && (
          <small>
            {!item.file && !item.imageUrl
              ? "تعذر جلب الصورة. يمكنك إرسال الرابط للمراجعة."
              : !item.referencePrice
                ? "السعر غير متاح من الرابط. أدخليه إن توفر."
                : "راجعي بيانات شي إن قبل الحفظ."}
          </small>
        )}
        <label>
          ملاحظة{" "}
          <input
            value={item.note}
            maxLength={2000}
            disabled={disabled}
            placeholder="أي تفاصيل تخص هذا المنتج"
            onChange={(e) => field("note", e.target.value)}
          />
        </label>
        <div className="price-observation" role="status">
          {item.referencePrice ? (
            <>
              <span>السعر المرجعي</span>
              <strong>
                <bdi>
                  {item.referencePrice}{" "}
                  {item.referenceCurrency || "حددي العملة"}
                </bdi>
              </strong>
            </>
          ) : reading ? (
            "جارٍ استخراج السعر…"
          ) : item.extraction?.candidates.length ? (
            "اختاري السعر الصحيح من التفاصيل"
          ) : (
            "يمكنك إدخال السعر من التفاصيل إن تعذرت قراءته"
          )}
        </div>
        {csrf && item.referencePrice && item.referenceCurrency && (
          <Estimate
            csrf={csrf}
            key={JSON.stringify([
              item.referencePrice,
              item.referenceCurrency,
              item.url,
              item.sku,
            ])}
            item={item}
          />
        )}
        {item.extraction && (
          <p role="status">
            قُرئت الصورة · الثقة {Math.round(item.extraction.confidence)}% ·{" "}
            {item.extraction.needsReview
              ? "القراءة ملتبسة؛ افتحي التفاصيل وحددي القيم الصحيحة"
              : "راجعي القيم قبل الحفظ"}{" "}
            · {item.extraction.candidates.length} أسعار محتملة
          </p>
        )}
        <div className="ops-actions">
          {onRead && item.file && (
            <button
              type="button"
              className="btn secondary"
              disabled={disabled || reading}
              onClick={onRead}
            >
              <ScanText size={16} />
              {reading ? "جارٍ قراءة الصورة…" : "قراءة بيانات الصورة"}
            </button>
          )}
          <button
            type="button"
            className="btn secondary"
            onClick={() => setAdvanced(!advanced)}
            aria-expanded={advanced}
          >
            {advanced
              ? "إغلاق التفاصيل"
              : item.extraction?.needsReview
                ? "مراجعة السعر والتفاصيل"
                : "السعر المرجعي والتفاصيل"}
          </button>
          {onRemove && (
            <button
              type="button"
              className="btn ghost"
              disabled={disabled}
              onClick={onRemove}
            >
              {onRemoveLabel}
            </button>
          )}
        </div>
        {advanced && (
          <div className="intake-reference">
            <p>هذا سعر مرجعي للمراجعة، وليس فاتورة أو مبلغًا مستحقًا.</p>
            <div className="intake-variants">
              <label>
                السعر المرجعي{" "}
                <input
                  inputMode="decimal"
                  value={item.referencePrice || ""}
                  disabled={disabled}
                  onChange={(e) => field("referencePrice", e.target.value)}
                />
              </label>
              <label>
                العملة{" "}
                <select
                  value={item.referenceCurrency || ""}
                  disabled={disabled}
                  onChange={(e) => field("referenceCurrency", e.target.value)}
                >
                  <option value="">حددي العملة</option>
                  {["SAR", "YER", "USD", "AED", "EUR", "GBP"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                كود المنتج{" "}
                <input
                  value={item.sku || ""}
                  maxLength={100}
                  disabled={disabled}
                  onChange={(e) => field("sku", e.target.value)}
                />
              </label>
            </div>
            {item.extraction && (
              <>
                <p>
                  قراءة آلية من الصورة · الثقة{" "}
                  {Math.round(item.extraction.confidence)}% ·{" "}
                  {new Date(item.extraction.at).toLocaleString("ar")}{" "}
                  {item.extraction.needsReview
                    ? "— تحتاج مراجعة"
                    : "— راجعيها قبل الإرسال"}
                </p>
                {item.extraction.candidates.map((c, i) => (
                  <button
                    key={i}
                    type="button"
                    className="btn secondary"
                    disabled={disabled}
                    onClick={() =>
                      onChange({
                        ...item,
                        referencePrice: c.amount,
                        referenceCurrency: c.currency === "$" ? "" : c.currency,
                      })
                    }
                  >
                    استخدام {c.amount} {c.currency}{" "}
                    {c.label === "before"
                      ? "(قبل الخصم)"
                      : c.label === "after"
                        ? "(بعد الخصم)"
                        : ""}
                  </button>
                ))}
                {item.extraction.discounts?.map((d, i) => (
                  <p key={"discount" + i}>
                    نسبة ظاهرة في الصورة: {d.percent}% — قد تخص عرضًا أو مقارنة،
                    ولم تُطبق على السعر.
                  </p>
                ))}
                {item.extraction.codes?.map((c, i) => (
                  <p key={"code" + i}>
                    رمز ظاهر: {c.value} — غير متحقق من صلاحيته.
                  </p>
                ))}
                <details>
                  <summary>النص المقروء من الصورة</summary>
                  <p dir="auto" style={{ whiteSpace: "pre-wrap" }}>
                    {item.extraction.text}
                  </p>
                </details>
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function Estimate({ csrf, item }: { csrf: string; item: IntakeCard }) {
  const [label, setLabel] = useState("جارٍ حساب السعر…");
  const { referencePrice, referenceCurrency, sku, url } = item;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/operations/intake/customer/quote", {
          method: "POST",
          headers: { "X-ASOOM-CSRF": csrf, "Content-Type": "application/json" },
          body: JSON.stringify({ referencePrice, referenceCurrency, sku, url }),
          signal: controller.signal,
        });
        const { quote } = await response.json();
        if (!controller.signal.aborted)
          setLabel(
            quote
              ? "سعر البيع التقديري للقطعة " +
                  quote.unitPrice +
                  " " +
                  quote.currency
              : "سعر البيع بعد المراجعة",
          );
      } catch {
        if (!controller.signal.aborted) setLabel("سعر البيع بعد المراجعة");
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [csrf, referencePrice, referenceCurrency, sku, url]);
  return (
    <strong role="status" className="intake-estimate">
      {label}
    </strong>
  );
}
