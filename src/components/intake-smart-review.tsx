"use client";
import PrivateIntakeImage from "./private-intake-image";
import { useEffect, useState, useRef } from "react";
import { smartApi } from "@/lib/intake/admin-api";
import { decimalString, exponent } from "@/lib/intake/smart-pricing";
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
export default function IntakeSmartReview({
  production,
  requestId,
  item,
  saved,
}: {
  production: boolean;
  requestId: string;
  item: Partial<ProductAttributes> & {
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
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let mounted = true;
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
        setName((n) => n || result.product.name || "");
        // Do not replace a persisted reviewed price or a value typed while analysis was pending.
        if (!edited.current && !item.pricing && result.proposal) {
          setPrice((p) => p || result.proposal!.unitPrice);
          setCurrency((c) => (c === "SAR" ? result.proposal!.currency : c));
        }
      } catch (e) {
        if (mounted) setMessage((e as Error).message);
      }
    });
    return () => {
      mounted = false;
    };
  }, [production, requestId, item.id, item.pricing, attempt]);
  return (
    <section className="smart-review" aria-label="تحليل المنتج واقتراح السعر">
      {!analysis && !message && (
        <p role="status">
          في قائمة التحليل: مراجعة الرابط والمكتبة واقتراح السعر…
        </p>
      )}
      {analysis && (
        <>
          {analysis.observation?.name && (
            <strong>{analysis.observation.name}</strong>
          )}
          {analysis.observation?.referencePrice && (
            <p>
              سعر المورد وقت القراءة{" "}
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
              <summary>
                اقتراح الوحدة: {analysis.proposal.unitPrice}{" "}
                {analysis.proposal.currency}
              </summary>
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
      {!analysis && message && (
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => {
            setMessage("");
            retry((n) => n + 1);
          }}
        >
          إعادة التحليل
        </button>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await smartApi(production, "intake/admin/price", "POST", {
              requestId,
              itemId: item.id,
              name,
              unitPrice: price,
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
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={160}
          />
        </label>
        <label>
          سعر الوحدة المراجع
          <input
            value={price}
            onChange={(e) => {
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
            onChange={(e) => {
              edited.current = true;
              setCurrency(e.target.value);
            }}
          >
            <option>SAR</option>
            <option>YER</option>
            <option>USD</option>
          </select>
        </label>
        <button className="btn secondary" disabled={busy}>
          مراجعة وحفظ تسعير المنتج
        </button>
      </form>
      <p role="status">{message}</p>
    </section>
  );
}
