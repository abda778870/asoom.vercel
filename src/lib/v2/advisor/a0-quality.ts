/**
 * A0 — جودة وتعريفات البيانات (المستشار التجاري).
 *
 * جرد البيانات، قاموس المقاييس، رصد النواقص، ووسم القديم المجهول.
 * بوابة القبول: المبيعات والتحصيل والمرتجعات والتكلفة متصالحة،
 * والقديم المجهول موسوم — وليس مُخمَّناً.
 *
 * قراءة فقط: لا تعديل تلقائي ولا كتابة.
 */
import { MoneyError } from "../exact-money";

/** تعريف مقياس واحد: المعنى، المصدر، الفترة، والعملة. */
export type MetricDefinition = {
  id: string;
  /** اسم عربي للعرض. */
  label: string;
  /** المصدر الصريح للبيانات. */
  source: string;
  /** هل يتراكم أم لحظي؟ */
  kind: "flow" | "stock";
  /** هل يُفصل بالعملة؟ (المال دائماً نعم) */
  perCurrency: boolean;
  /** هل يحتاج التكلفة معلومة؟ */
  requiresKnownCost: boolean;
};

export const METRIC_DICTIONARY: readonly MetricDefinition[] = [
  {
    id: "sales.revenue",
    label: "الإيراد المحقق",
    source: "v2 revenue recognized on actual delivery",
    kind: "flow",
    perCurrency: true,
    requiresKnownCost: false,
  },
  {
    id: "sales.collected",
    label: "التحصيل المعتمد",
    source: "v2 approved transfers only (proof is not payment)",
    kind: "flow",
    perCurrency: true,
    requiresKnownCost: false,
  },
  {
    id: "sales.returns",
    label: "المرتجعات",
    source: "v2 returns at net customer price",
    kind: "flow",
    perCurrency: true,
    requiresKnownCost: false,
  },
  {
    id: "sales.advances",
    label: "الدفعات المقدمة (التزام)",
    source: "v2 advances held as liability",
    kind: "stock",
    perCurrency: true,
    requiresKnownCost: false,
  },
  {
    id: "profit.gross",
    label: "الربح الإجمالي",
    source: "revenue minus known cost",
    kind: "flow",
    perCurrency: true,
    requiresKnownCost: true,
  },
  {
    id: "inventory.reserved",
    label: "الكميات المحجوزة",
    source: "v2 reservations minus purchased",
    kind: "stock",
    perCurrency: false,
    requiresKnownCost: false,
  },
] as const;

export function metricDefinition(id: string): MetricDefinition {
  const m = METRIC_DICTIONARY.find((x) => x.id === id);
  if (!m) throw new MoneyError(`UNKNOWN_METRIC:${id}`);
  return m;
}

// ─────────────────────────────────────────────────────────────
// بيانات ناقصة / قديمة مجهولة → مُوسَمة، لا مُخمَّنة
// ─────────────────────────────────────────────────────────────

export type DataGap =
  | { kind: "unknown-cost"; ref: string }
  | { kind: "missing-currency"; ref: string }
  | { kind: "legacy-untagged"; ref: string }
  | { kind: "unreconciled"; ref: string };

export type QualityReport = {
  /** هل البيانات مقبولة لبناء التحليلات؟ */
  acceptable: boolean;
  gaps: readonly DataGap[];
  /** إحصاءات ملخصة. */
  counts: {
    unknownCost: number;
    missingCurrency: number;
    legacyUntagged: number;
    unreconciled: number;
  };
};

/**
 * يجرد جودة البيانات. أي فجوة مالية تمنع القبول — لا يُفترض صفر ولا عملة.
 */
export function assessDataQuality(input: {
  rows: readonly {
    ref: string;
    costMinor: string | null;
    currency: string | null;
    legacySource: boolean;
    tagged: boolean;
    reconciled: boolean;
  }[];
}): QualityReport {
  const gaps: DataGap[] = [];
  let unknownCost = 0,
    missingCurrency = 0,
    legacyUntagged = 0,
    unreconciled = 0;
  for (const r of input.rows) {
    if (r.costMinor === null) {
      unknownCost++;
      gaps.push({ kind: "unknown-cost", ref: r.ref });
    }
    if (r.currency === null) {
      missingCurrency++;
      gaps.push({ kind: "missing-currency", ref: r.ref });
    }
    if (r.legacySource && !r.tagged) {
      legacyUntagged++;
      gaps.push({ kind: "legacy-untagged", ref: r.ref });
    }
    if (!r.reconciled) {
      unreconciled++;
      gaps.push({ kind: "unreconciled", ref: r.ref });
    }
  }
  return {
    acceptable:
      unknownCost === 0 &&
      missingCurrency === 0 &&
      legacyUntagged === 0 &&
      unreconciled === 0,
    gaps,
    counts: { unknownCost, missingCurrency, legacyUntagged, unreconciled },
  };
}

/**
 * A0 — لا يبني تحليلاً على بيانات غير مقبولة.
 */
export function assertReadyForAnalysis(report: QualityReport): true {
  if (!report.acceptable)
    throw new MoneyError(`DATA_NOT_READY:${report.counts.unknownCost}/${report.counts.missingCurrency}/${report.counts.legacyUntagged}/${report.counts.unreconciled}`);
  return true;
}
