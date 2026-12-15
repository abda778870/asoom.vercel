"use client";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import ImagePicker from "./image-picker";
import { variantFromDetails, editVariantDetail } from "@/lib/intake/variant";
import { ItemDraft, MAX_ORDER_ITEMS, PricingMode } from "@/lib/order-items";
import { currencyLabel, Currency, money } from "@/lib/domain";
export default function OrderItemsEditor({
  rows,
  onChange,
  mode,
  onModeChange,
  currency,
  imagesReady,
}: {
  rows: ItemDraft[];
  onChange: Dispatch<SetStateAction<ItemDraft[]>>;
  imagesReady: boolean;
  mode: PricingMode;
  onModeChange: (mode: PricingMode) => void;
  currency: Currency;
}) {
  function update(key: string, field: keyof ItemDraft, value: string) {
    onChange((previous) =>
      previous.map((row) =>
        row.key === key ? { ...row, [field]: value } : row,
      ),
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
          <ImagePicker
            label={`صورة المنتج ${index + 1}`}
            disabled={!imagesReady}
            value={row.image || row.imageUrl}
            onChange={(image) =>
              onChange((previous) =>
                previous.map((current) =>
                  current.key === row.key
                    ? {
                        ...current,
                        image,
                        imagePath: undefined,
                        imageUrl: undefined,
                      }
                    : current,
                ),
              )
            }
          />
          {!imagesReady && (
            <p className="form-note">
              رفع صور المنتجات يحتاج تحديث النظام 010.
            </p>
          )}
          <label>
            اسم المنتج
            <input
              name={index === 0 ? "product" : undefined}
              value={row.name}
              required
              maxLength={160}
              placeholder="اكتبي اسم المنتج كما راجعته"
              onChange={(e) => update(row.key, "name", e.target.value)}
            />
          </label>
          <OrderVariantFields
            details={row.details}
            onChange={(details) => update(row.key, "details", details)}
          />
          <label>
            التفاصيل / المقاس (اختياري)
            <textarea
              value={row.details}
              maxLength={3000}
              rows={2}
              placeholder="أي وصف، مقاس، لون، موديل أو ملاحظة…"
              onChange={(e) => update(row.key, "details", e.target.value)}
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
                onChange={(e) => update(row.key, "quantity", e.target.value)}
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
                  onChange={(e) => update(row.key, "unitPrice", e.target.value)}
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
              onClick={() =>
                onChange((previous) =>
                  previous.filter((current) => current.key !== row.key),
                )
              }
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
          onChange((previous) => [
            ...previous,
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

function OrderVariantFields({
  details,
  onChange,
}: {
  details: string;
  onChange: (details: string) => void;
}) {
  const [fields, setFields] = useState(() => variantFromDetails(details)),
    last = useRef(details);
  useEffect(() => {
    if (last.current !== details) {
      last.current = details;
      setFields(variantFromDetails(details));
    }
  }, [details]);
  const change = (field: "size" | "color" | "url", value: string) => {
    setFields((current) => ({ ...current, [field]: value }));
    const next = editVariantDetail(details, field, value);
    last.current = next;
    onChange(next);
  };
  return (
    <>
      <div className="form-grid">
        <label>
          المقاس
          <input
            value={fields.size}
            maxLength={80}
            placeholder="M أو 38"
            onChange={(e) => change("size", e.target.value)}
          />
        </label>
        <label>
          اللون
          <input
            value={fields.color}
            maxLength={80}
            placeholder="مثل أسود"
            onChange={(e) => change("color", e.target.value)}
          />
        </label>
      </div>
      <label>
        رابط هذا المنتج
        <input
          type="url"
          dir="ltr"
          value={fields.url}
          aria-label="رابط هذا المنتج"
          maxLength={2500}
          placeholder="https://…"
          onChange={(e) => change("url", e.target.value)}
        />
        <small>
          يُحفظ الرابط مع هذا المنتج. القراءة الآلية ومراجعة الصور متاحتان من
          استقبال الطلبات؛ لا يُجلب سعر تلقائيًا في هذا النموذج.
        </small>
      </label>
    </>
  );
}
