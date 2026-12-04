"use client";
import { ItemDraft, MAX_ORDER_ITEMS, PricingMode } from "@/lib/order-items";
import { currencyLabel, Currency, money } from "@/lib/domain";
export default function OrderItemsEditor({
  rows,
  onChange,
  mode,
  onModeChange,
  currency,
}: {
  rows: ItemDraft[];
  onChange: (rows: ItemDraft[]) => void;
  mode: PricingMode;
  onModeChange: (mode: PricingMode) => void;
  currency: Currency;
}) {
  function update(index: number, field: keyof ItemDraft, value: string) {
    onChange(
      rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  }
  return (
    <section className="order-items-editor" aria-label="منتجات الطلب">
      <label>
        طريقة التسعير
        <select
          value={mode}
          onChange={(e) => onModeChange(e.target.value as PricingMode)}
        >
          <option value="manual">إجمالي الطلب فقط</option>
          <option value="per_item">سعر لكل منتج — الإجمالي تلقائي</option>
        </select>
      </label>
      <p className="muted">
        التفاصيل والمقاس اختيارية ونص حر.{" "}
        {mode === "manual"
          ? "اكتبي الإجمالي تحت، دون الحاجة لأسعار المنتجات."
          : "سعر الوحدة × الكمية لكل منتج، بعملة الطلب نفسها."}
      </p>
      {rows.map((row, index) => (
        <fieldset key={row.key} className="order-item-editor">
          <legend>المنتج {index + 1}</legend>
          <label>
            اسم المنتج
            <input
              name={index === 0 ? "product" : undefined}
              value={row.name}
              required
              maxLength={160}
              placeholder="مثال: ألماس 23 أو iPhone"
              onChange={(e) => update(index, "name", e.target.value)}
            />
          </label>
          <label>
            التفاصيل / المقاس (اختياري)
            <textarea
              value={row.details}
              maxLength={3000}
              rows={2}
              placeholder="أي وصف، مقاس، لون، موديل أو ملاحظة…"
              onChange={(e) => update(index, "details", e.target.value)}
            />
          </label>
          <div className="form-grid">
            <label>
              الكمية
              <input
                name={index === 0 ? "quantity" : undefined}
                type="number"
                min="1"
                max="10000"
                step="1"
                required
                value={row.quantity}
                onChange={(e) => update(index, "quantity", e.target.value)}
              />
            </label>
            {mode === "per_item" && (
              <label>
                سعر الوحدة ({currencyLabel[currency]})
                <input
                  type="number"
                  min="0"
                  max="99999999999.99"
                  step="0.01"
                  required
                  value={row.unitPrice}
                  onChange={(e) => update(index, "unitPrice", e.target.value)}
                />
              </label>
            )}
          </div>
          {mode === "per_item" && (
            <p>
              مجموع المنتج:{" "}
              <b>
                {money(
                  (Math.round((Number(row.unitPrice) || 0) * 100) *
                    (Number(row.quantity) || 0)) /
                    100,
                )}{" "}
                {currencyLabel[currency]}
              </b>
            </p>
          )}
          {rows.length > 1 && (
            <button
              type="button"
              className="btn secondary"
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
            >
              حذف المنتج {index + 1}
            </button>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        className="btn secondary"
        disabled={rows.length >= MAX_ORDER_ITEMS}
        onClick={() =>
          onChange([
            ...rows,
            {
              key: crypto.randomUUID(),
              name: "",
              details: "",
              quantity: "1",
              unitPrice: "",
            },
          ])
        }
      >
        إضافة منتج
      </button>
    </section>
  );
}
export function draftTotal(rows: ItemDraft[]) {
  return (
    rows.reduce(
      (sum, row) =>
        sum +
        Math.round((Number(row.unitPrice) || 0) * 100) *
          (Number(row.quantity) || 0),
      0,
    ) / 100
  );
}
