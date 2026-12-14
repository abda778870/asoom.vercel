/** Public, customer-safe product metadata. Reference observations are NEVER approved sale prices. */
export type PriceObservation = {
  amount: string;
  currency: string;
  label: "reference" | "before" | "after";
  evidence: string;
};
export type ProductExtraction = {
  source: "browser-ocr-unverified";
  at: string;
  confidence: number;
  text: string;
  candidates: PriceObservation[];
  discounts: { percent: string; evidence: string }[];
  codes: { value: string; evidence: string }[];
  needsReview: boolean;
};
export type ProductAttributes = {
  name: string;
  size: string;
  color: string;
  sku: string;
  referencePrice: string;
  referenceCurrency: string;
  extraction?: ProductExtraction;
};
export function normalizeDigits(value: string) {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",");
}
export function productIdentity(link: string) {
  try {
    if (link.length > 4096) return null;
    const u = new URL(link);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
      return null;
    const shein = /(^|\.)shein\.com$/i.test(u.hostname);
    const pathId = shein
      ? u.pathname.match(/-p-(\d{1,30})(?:\.html)?\/?$/i)?.[1]
      : undefined;
    const goods = u.searchParams.getAll("goods_id");
    const queryId =
      shein && goods.length === 1 && /^\d{1,30}$/.test(goods[0])
        ? goods[0]
        : undefined;
    const id =
      pathId && queryId && pathId !== queryId ? undefined : pathId || queryId;
    return {
      url: u.href,
      supplier: shein ? "SHEIN" : "other",
      productId: id || undefined,
    };
  } catch {
    return null;
  }
}
export function parseProductText(
  raw: string,
  confidence: number,
  at = new Date().toISOString(),
): ProductAttributes {
  // Invalid engine/client confidence must not promote otherwise plausible evidence.
  confidence =
    Number.isFinite(confidence) && confidence >= 0 && confidence <= 100
      ? confidence
      : 0;
  const text = normalizeDigits(raw)
      .replace(/[‎‏‪-‮⁦-⁩]/g, "")
      .slice(0, 12000),
    candidates: PriceObservation[] = [];
  // Bare numbers (quantities, timestamps, discounts, SKU) must never become invented prices.
  const token =
    "(?:SAR|USD|YER|AED|EUR|GBP|ر\\.?\\s?س\\.?|ريال\\s*سعودي|ريال\\s*يمني|د\\.?إ\\.?|[$€£])";
  const price = new RegExp(
    `(?<![\\p{L}\\p{N}_.,+\\-])(?:(${token})\\s*(\\d[\\d.,]*)|(\\d[\\d.,]*)\\s*(${token}))(?![\\p{L}\\p{N}_.,%٪])`,
    "giu",
  );
  let previousPriceEnd = 0;
  let conflictingLabels = false;
  for (const m of text.matchAll(price)) {
    const mark = (m[1] || m[4]).toUpperCase().replace(/\s/g, ""),
      rawAmount = m[2] || m[3];
    // Merge the supplied decimal-comma support WITHOUT restoring prefix matches
    // or stripping arbitrary grouping. One comma + 1–2 digits is decimal;
    // groups of exactly three remain thousands. Other mixed forms need review.
    const amount = /^\d+,\d{1,2}$/.test(rawAmount)
      ? rawAmount.replace(",", ".")
      : /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(rawAmount)
        ? rawAmount.replace(/,/g, "")
        : "";
    if (!amount || Number(amount) <= 0 || Number(amount) > 1e9) continue;
    const currency = /SAR|ر\.?س|سعودي/.test(mark)
      ? "SAR"
      : /YER|يمني/.test(mark)
        ? "YER"
        : /USD/.test(mark)
          ? "USD"
          : /AED|إ/.test(mark)
            ? "AED"
            : /EUR|€/.test(mark)
              ? "EUR"
              : /GBP|£/.test(mark)
                ? "GBP"
                : "$";
    const start = m.index || 0;
    const end = start + m[0].length;
    const prefix = text.slice(
      Math.max(
        previousPriceEnd,
        text.lastIndexOf("\n", start - 1) + 1,
        start - 40,
      ),
      start,
    );
    previousPriceEnd = end;
    const context = (prefix + m[0]).trim();
    const before = /\b(?:was|before|original)\b|قبل/i.test(prefix);
    const after = /\b(?:now|sale price)\b|بعد|الآن/i.test(prefix);
    conflictingLabels ||= before && after;
    // Conflicting labels remain reference observations requiring explicit review.
    const label =
      before && !after ? "before" : after && !before ? "after" : "reference";
    if (!candidates.some((c) => c.amount === amount && c.currency === currency))
      candidates.push({ amount, currency, label, evidence: context.trim() });
  }
  const sku =
    text.match(
      /(?:SKU|product\s*(?:id|code)|كود(?:\s*المنتج)?|رقم\s*المنتج)\s*[:#-]?\s*([A-Z0-9_-]{4,60})/i,
    )?.[1] || "";
  let color =
    text
      .match(/(?:color|colour|اللون)\s*[:：]\s*([^\n]{1,60})/i)?.[1]
      ?.trim() || "";
  let size =
    text.match(/(?:size|المقاس)\s*[:：]\s*([^\n]{1,40})/i)?.[1]?.trim() || "";
  const variants = [
    ...text.matchAll(
      /^([^\n/]{1,50})\s*\/\s*(\d{1,3}\s*\([A-Z0-9]+\)|[2-9]?[XSML]{1,4})(?:\s+[vV▼])?\s*$/gm,
    ),
  ];
  if (variants.length === 1 && confidence >= 75) {
    color ||= variants[0][1].trim();
    size ||= variants[0][2].trim();
  }
  const name =
    confidence >= 75
      ? text
          .split("\n")
          .map((s) => s.trim())
          .find(
            (s) =>
              s.length >= 8 &&
              s.length <= 160 &&
              !/^(?:sold by|#|[$£€]|size\s*:|color\s*:|colour\s*:|SKU\s*:|المقاس|اللون|رقم المنتج|كود|\d|turn on|items\(|estimated|enjoy|free shipping|sort |lower than|lowest|flash sale|almost |with galaxy)/i.test(
                s,
              ) &&
              !/^SHEIN$/i.test(s) &&
              !s.includes(" / "),
          ) || ""
      : "";
  const discounts = [...text.matchAll(/(\d{1,2}(?:\.\d{1,2})?|100)\s*[%٪]/g)]
    .filter((m) => Number(m[1]) <= 100)
    .map((m) => ({
      percent: m[1],
      evidence: text
        .slice(Math.max(0, m.index! - 20), m.index! + m[0].length + 20)
        .trim(),
    }));
  const codes = [
    ...text.matchAll(
      /(?:coupon(?:\s*code)?|promo(?:\s*code)?|رمز\s*الخصم|كوبون)\s*[:：]\s*([A-Z0-9_-]{3,40})/gi,
    ),
  ].map((m) => ({ value: m[1], evidence: m[0] }));
  const current = candidates.filter((c) => c.label !== "before");
  const confident =
    confidence >= 75 && current.length === 1 && !conflictingLabels;
  return {
    name,
    size,
    color,
    sku,
    referencePrice: confident ? current[0].amount : "",
    referenceCurrency:
      confident && current[0].currency !== "$" ? current[0].currency : "",
    extraction: {
      source: "browser-ocr-unverified",
      at,
      confidence: Math.max(0, Math.min(100, confidence)),
      text,
      candidates,
      discounts,
      codes,
      needsReview: !confident || current[0]?.currency === "$",
    },
  };
}
export function safeProductAttributes(
  input: Record<string, unknown>,
): ProductAttributes {
  const string = (k: string, n: number) =>
    typeof input[k] === "string" ? (input[k] as string).trim().slice(0, n) : "";
  const result: ProductAttributes = {
    name: string("name", 160),
    size: string("size", 80),
    color: string("color", 80),
    sku: string("sku", 100),
    referencePrice: string("referencePrice", 32),
    referenceCurrency: string("referenceCurrency", 12),
  };
  if (
    result.referencePrice &&
    !/^\d{1,10}(?:\.\d{1,2})?$/.test(normalizeDigits(result.referencePrice))
  )
    throw Error("INVALID_REFERENCE_PRICE");
  const x = input.extraction;
  if (x && typeof x === "object" && !Array.isArray(x)) {
    const e = x as Record<string, unknown>;
    if (
      typeof e.text === "string" &&
      typeof e.confidence === "number" &&
      Number.isFinite(e.confidence)
    ) {
      result.extraction = parseProductText(
        e.text,
        e.confidence,
        typeof e.at === "string" && Number.isFinite(Date.parse(e.at))
          ? e.at
          : new Date().toISOString(),
      ).extraction;
    }
  }
  return result;
}
export function productDescription(
  item: Partial<ProductAttributes> & { note?: string; url?: string },
  id: string,
) {
  return [
    item.size && `المقاس: ${item.size}`,
    item.color && `اللون: ${item.color}`,
    item.sku && `كود المنتج: ${item.sku}`,
    item.note,
    item.url,
    `مرجع استقبال: ${id}`,
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 3000);
}
