/**
 * A1 — تحليل وصفي (مبيعات/عملاء/منتجات/RFM/مقارنات).
 *
 * قيود إلزامية:
 *  - العملات تُفصل دائماً؛ لا جمع بين عملات مختلفة.
 *  - الفترات صريحة ومحددة؛ لا "آخر 30 يوماً" ضمنياً بلا بيان.
 *  - وصف فقط: لا تنبؤ ولا ادعاء توقع.
 *
 * قراءة فقط، دوال خالصة.
 */
import { MoneyError } from "../exact-money";

export type Period = { from: string; to: string };

export function assertPeriod(p: Period): true {
  for (const d of [p.from, p.to]) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
      !Number.isFinite(Date.parse(d)) ||
      new Date(d).toISOString().slice(0, 10) !== d
    )
      throw new MoneyError("INVALID_PERIOD");
  }
  if (Date.parse(p.from) > Date.parse(p.to))
    throw new MoneyError("PERIOD_ORDER");
  return true;
}

export function inPeriod(dateIso: string, p: Period): boolean {
  const t = Date.parse(dateIso);
  if (!Number.isFinite(t)) throw new MoneyError("INVALID_DATE");
  const endOfDay = /^\d{4}-\d{2}-\d{2}$/.test(p.to) ? 86_399_999 : 0;
  return t >= Date.parse(p.from) && t <= Date.parse(p.to) + endOfDay;
}

export type SalesRow = {
  currency: string;
  amountMinor: string;
  at: string;
  customerId: string;
  productId: string;
};

export type DescriptiveResult = {
  /** مبيعات مجمّعة لكل عملة (لا جمع متقاطع). */
  byCurrency: Record<string, { count: number; totalMinor: string }>;
  topCustomers: { customerId: string; currency: string; totalMinor: string }[];
  topProducts: { productId: string; currency: string; totalMinor: string }[];
  /** ملاحظة صريحة: هذا وصف لا تنبؤ. */
  note: "descriptive-only";
};

/** تجميع وصفيفي مع فصل صارم للعملات. */
export function describeSales(
  rows: readonly SalesRow[],
  period: Period,
  opts: { topN?: number } = {},
): DescriptiveResult {
  assertPeriod(period);
  const topN = opts.topN ?? 5;
  if (!Number.isSafeInteger(topN) || topN < 1 || topN > 100)
    throw new MoneyError("INVALID_TOPN");
  const filtered = rows.filter((r) => inPeriod(r.at, period));

  const byCurrency: Record<string, { count: number; totalMinor: string }> = {};
  const cust = new Map<string, bigint>();
  const prod = new Map<string, bigint>();

  for (const r of filtered) {
    if (!/^\d+$/.test(r.amountMinor)) throw new MoneyError("INVALID_AMOUNT");
    if (!/^[A-Z]{3}$/.test(r.currency))
      throw new MoneyError("INVALID_CURRENCY");
    const c = byCurrency[r.currency] ?? { count: 0, totalMinor: "0" };
    byCurrency[r.currency] = {
      count: c.count + 1,
      totalMinor: (BigInt(c.totalMinor) + BigInt(r.amountMinor)).toString(),
    };
    // isolate by currency in keys to prevent cross-currency mixing
    const ck = `${r.customerId}\u0000${r.currency}`;
    const pk = `${r.productId}\u0000${r.currency}`;
    cust.set(ck, (cust.get(ck) ?? BigInt(0)) + BigInt(r.amountMinor));
    prod.set(pk, (prod.get(pk) ?? BigInt(0)) + BigInt(r.amountMinor));
  }

  const top = (m: Map<string, bigint>) =>
    [...m.entries()]
      .sort((a, b) =>
        a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : a[1] > b[1] ? -1 : 1,
      )
      .slice(0, topN);

  return {
    byCurrency,
    topCustomers: top(cust).map(([k, v]) => {
      const [customerId, currency] = k.split("\u0000");
      return { customerId, currency, totalMinor: v.toString() };
    }),
    topProducts: top(prod).map(([k, v]) => {
      const [productId, currency] = k.split("\u0000");
      return { productId, currency, totalMinor: v.toString() };
    }),
    note: "descriptive-only",
  };
}

// ─────────────────────────────────────────────────────────────
// RFM — Recency / Frequency / Monetary (وصفي)
// ─────────────────────────────────────────────────────────────

export type RfmSegment = "champions" | "loyal" | "at-risk" | "lost" | "new";

export type RfmRow = {
  customerId: string;
  currency: string;
  recencyDays: number;
  frequency: number;
  monetaryMinor: string;
};

/**
 * تصنيف RFM بقواعد صريحة ومعلنة؛ لا نموذج تعلّم ولا توقع.
 */
export function rfmSegment(
  row: RfmRow,
  thresholds: {
    recencyDays: number;
    frequency: number;
    monetaryMinor: string;
  },
): RfmSegment {
  if (
    !Number.isSafeInteger(row.recencyDays) ||
    row.recencyDays < 0 ||
    !Number.isSafeInteger(row.frequency) ||
    row.frequency < 0 ||
    !/^\d+$/.test(row.monetaryMinor)
  )
    throw new MoneyError("INVALID_RFM_INPUT");
  const monetary = BigInt(row.monetaryMinor);
  const threshold = BigInt(thresholds.monetaryMinor);
  const recent = row.recencyDays <= thresholds.recencyDays;
  const frequent = row.frequency >= thresholds.frequency;
  const valuable = monetary >= threshold;

  if (recent && frequent && valuable) return "champions";
  if (frequent && valuable) return "loyal";
  if (!recent && (frequent || valuable)) return "at-risk";
  if (!recent && !frequent && !valuable) return "lost";
  return "new";
}
