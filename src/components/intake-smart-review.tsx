"use client";
import PrivateIntakeImage from "./private-intake-image";
import { useEffect, useState, useRef } from "react";
import { smartApi } from "@/lib/intake/admin-api";
import {
  decimalUnits,
  decimalString,
  exponent,
} from "@/lib/intake/smart-pricing";
import type { ProductAttributes } from "@/lib/intake/product";
import type { LinkObservation } from "@/lib/intake/link-analysis";
import type { LibraryEntry } from "@/lib/operations/product-intelligence";
import type { suggestSale } from "@/lib/intake/smart-pricing";
// Two actual requests at a time across mounted review cards; no giant 30-product payload.
let active = 0;
const waiting: (() => void)[] = [];
async function limited<T>(run: () => Promise<T>) {
  if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await run();
  } finally {
    active--;
    waiting.shift()?.();
  }
}
type Analysis = {
  imageUrl?: string;
  imageWarning?: string;
  product: Partial<ProductAttributes>;
  observation?: LinkObservation;
  proposal?: ReturnType<typeof suggestSale>;
  matches: { entry: LibraryEntry; reasons: string[]; variant: boolean }[];
  missing: string;
  productKey: string;
  policyScope: string;
  analyzedAt: string;
};
function reviewedPrice(input: string, currency: string) {
  const value = input
    .trim()
    .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 15))
    .replace(/[٫،,]/g, ".");
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return "";
  try {
    const digits = exponent(currency),
      units = decimalUnits(value, digits);
    return units > BigInt(0) ? decimalString(units, digits) : "";
  } catch {
    return "";
  }
}

export default function IntakeSmartReview({
  production,
  requestId,
  item,
  saved,
}: {
  production: boolean;
  requestId: string;
  item: Partial<ProductAttributes> & {
    cartUrl?: string;
    id: string;
    pricing?: { minor: string; currency: string; name: string };
  };
  saved: () => Promise<void>;
}) {
  const [analysis, setAnalysis] = useState<Analysis>(),
    [name, setName] = useState(item.pricing?.name || item.name || ""),
    [price, setPrice] = useState(
      item.pricing
        ? decimalString(
            BigInt(item.pricing.minor),
            exponent(item.pricing.currency),
          )
        : "",
    ),
    [currency, setCurrency] = useState(item.pricing?.currency || "SAR"),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const edited = useRef(false);
  const named = useRef(false);
  const [failure, setFailure] = useState("");
  const normalized = reviewedPrice(price, currency);
  const suggestion = analysis?.proposal;
  const differs =
    suggestion &&
    (currency !== suggestion.currency ||
      normalized !== reviewedPrice(suggestion.unitPrice, suggestion.currency));
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let mounted = true;
    setFailure("");
    setAnalysis(undefined);
    void limited(async () => {
      if (!mounted) return;
      try {
        const result = await smartApi<Analysis>(
          production,
          "intelligence/analyze",
          "POST",
          {
            requestId,
            itemId: item.id,
            operationId: crypto.randomUUID(),
            fetchLink: true,
          },
        );
        if (!mounted) return;
        setAnalysis(result);
        if (!named.current) setName((n) => n || result.product.name || "");
        // Do not replace a persisted reviewed price or a value typed while analysis was pending.
        if (!edited.current && !item.pricing && result.proposal) {
          setPrice((p) => p || result.proposal!.unitPrice);
          setCurrency((c) => (c === "SAR" ? result.proposal!.currency : c));
        }
      } catch (e) {
        if (mounted) setFailure((e as Error).message);
      }
    });
    return () => {
      mounted = false;
    };
  }, [production, requestId, item.id, item.pricing, attempt]);
  return (
    <section className="smart-review" aria-label="تحليل المنتج واقتراح السعر">
      {item.cartUrl && (
        <strong>منتج من سلة مشتركة · راجعي المقاس واللون والكمية</strong>
      )}
      {!analysis && !failure && (
        <p role="status">
          في قائمة التحليل: مراجعة الرابط والمكتبة واقتراح السعر…
        </p>
      )}
      {analysis && (
        <div className="review-prices">
          <div>
            السعر المرجعي
            <bdi>
              {analysis.product.referencePrice
                ? [
                    analysis.product.referencePrice,
                    analysis.product.referenceCurrency || "عملة غير محددة",
                  ].join(" ")
                : "غير متاح"}
            </bdi>
          </div>
          <div>
            بيع القطعة المقترح
            <bdi>
              {suggestion
                ? [suggestion.unitPrice, suggestion.currency].join(" ")
                : "يحتاج مراجعة"}
            </bdi>
          </div>
        </div>
      )}
      {analysis && (
        <>
          {analysis.observation?.name && (
            <strong>{analysis.observation.name}</strong>
          )}
          {analysis.observation?.referencePrice &&
            (analysis.observation.referencePrice !==
              analysis.product.referencePrice ||
              analysis.observation.referenceCurrency !==
                analysis.product.referenceCurrency) && (
              <p role="status">
                سعر الرابط مختلف عن المرجع. راجعي السعر والعملة قبل الحفظ.{" "}
                <bdi>
                  {analysis.observation.referencePrice}{" "}
                  {analysis.observation.referenceCurrency}
                </bdi>
              </p>
            )}
          {analysis.imageUrl && (
            <PrivateIntakeImage
              url={analysis.imageUrl}
              production={production}
            />
          )}
          {analysis.observation?.category && (
            <p>النوع كما في المورد: {analysis.observation.category}</p>
          )}
          {analysis.imageWarning && (
            <p role="status">{analysis.imageWarning}</p>
          )}
          <p>
            {analysis.observation?.warning ||
              "حُللت البيانات المحفوظة والصورة المتاحة دون تخمين حقول ناقصة."}
          </p>
          {analysis.matches.length > 0 && (
            <details>
              <summary>
                {analysis.matches.length} مطابقات محتملة في المكتبة — مراجعة دون
                دمج تلقائي
              </summary>
              {analysis.matches.map((m) => (
                <article key={m.entry.key}>
                  <strong>{m.entry.name || m.entry.sku || "منتج محفوظ"}</strong>
                  <p>
                    {m.reasons.join(" · ")} ·{" "}
                    {m.variant
                      ? "المقاس واللون متوافقان"
                      : "راجعي المقاس واللون؛ لا نستبدل اختيار العميلة"}
                  </p>
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => {
                      if (!name && m.entry.name) setName(m.entry.name);
                      setMessage(
                        "استُخدم الاسم الناقص فقط؛ لم ننسخ سعرًا قديمًا أو نغيّر المقاس واللون.",
                      );
                    }}
                  >
                    استخدام الاسم إن كان ناقصًا
                  </button>
                </article>
              ))}
            </details>
          )}
          {analysis.proposal ? (
            <details>
              <summary>كيف حُسب سعر البيع؟</summary>
              <p>
                القيمة بعد الصرف {analysis.proposal.converted} · شحن القطعة{" "}
                {analysis.proposal.shipping} · رسوم {analysis.proposal.fee} ·
                ربح تقديري {analysis.proposal.projectedProfit}
              </p>
              <p>{analysis.proposal.warning}</p>
              <p>
                السياسة: {analysis.policyScope} · مفتاح المنتج:{" "}
                {analysis.productKey || "غير محدد"}
              </p>
              <p>{analysis.analyzedAt}</p>
            </details>
          ) : (
            <p>{analysis.missing}</p>
          )}
        </>
      )}
      {failure && (
        <p role="alert">
          {failure} · يمكنك إدخال السعر يدويًا أو إعادة التحليل.
        </p>
      )}
      {!analysis && failure && (
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => {
            setFailure("");
            retry((n) => n + 1);
          }}
        >
          إعادة التحليل
        </button>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!normalized || !name.trim()) return;
          edited.current = true;
          setMessage("");
          setBusy(true);
          try {
            await smartApi(production, "intake/admin/price", "POST", {
              requestId,
              itemId: item.id,
              name: name.trim(),
              unitPrice: normalized,
              currency,
            });
            await saved();
            setMessage("حُفظ السعر المراجع. لم تُعتمد فاتورة ولم تُسجل دفعة.");
          } catch (e) {
            setMessage((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          اسم المنتج الإداري
          <input
            value={name}
            disabled={busy}
            onChange={(e) => {
              named.current = true;
              setMessage("");
              setName(e.target.value);
            }}
            required
            maxLength={160}
          />
        </label>
        <div className="review-fields">
          <label>
            سعر الوحدة المراجع
            <input
              value={price}
              dir="ltr"
              disabled={busy}
              aria-invalid={!!price && !normalized}
              onChange={(e) => {
                setMessage("");
                edited.current = true;
                setPrice(e.target.value);
              }}
              required
              inputMode="decimal"
            />
          </label>
          <label>
            عملة السعر
            <select
              value={currency}
              disabled={busy}
              onChange={(e) => {
                setMessage("");
                edited.current = true;
                setCurrency(e.target.value);
              }}
            >
              <option>SAR</option>
              <option>YER</option>
              <option>USD</option>
            </select>
          </label>
        </div>
        {differs && (
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={() => {
              edited.current = true;
              setMessage("");
              setPrice(suggestion.unitPrice);
              setCurrency(suggestion.currency);
            }}
          >
            استخدام السعر المقترح وعملته
          </button>
        )}
        <div role="status" className="review-decision">
          {normalized ? (
            <>
              سعر البيع الذي سيُحفظ للقطعة{" "}
              <bdi>
                {normalized} {currency}
              </bdi>
            </>
          ) : price ? (
            currency === "YER" ? (
              "أدخلي مبلغًا موجبًا بالريال اليمني دون كسور أو فواصل آلاف."
            ) : (
              "أدخلي سعرًا موجبًا مثل ٤٩٫٩٠ دون فواصل آلاف."
            )
          ) : (
            "أدخلي سعر البيع أو انتظري الاقتراح."
          )}
        </div>
        <button
          className="btn secondary"
          disabled={busy || !normalized || !name.trim()}
        >
          {busy ? "جارٍ الحفظ…" : "مراجعة وحفظ تسعير المنتج"}
        </button>
      </form>
      <p role="status">{message}</p>
    </section>
  );
}
