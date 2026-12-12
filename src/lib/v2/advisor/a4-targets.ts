/**
 * A4 — الأهداف وأسباب الخسارة.
 *
 * قيود إلزامية:
 *  - تعريف كل مؤشر: الفترة والمصدر والعملة صريحة.
 *  - لا خلط بين السيولة (نقد) والربح/الخسارة (محاسبة استحقاق).
 *  - تحليل فروق مدعوم بالبيانات، لا تخمين.
 */
import { MoneyError } from "../exact-money";

export type TargetKind = "sales" | "profit" | "expenses";

export type Target = {
  id: string;
  kind: TargetKind;
  currency: string;
  period: { from: string; to: string };
  targetMinor: string;
  /** المصدر المعتمد لقياس التقدم. */
  source: string;
};

export function assertTarget(t: Target): true {
  if (!/^[A-Z]{3}$/.test(t.currency)) throw new MoneyError("INVALID_CURRENCY");
  if (!/^\d+$/.test(t.targetMinor)) throw new MoneyError("INVALID_TARGET");
  if (!t.source) throw new MoneyError("SOURCE_REQUIRED");
  for (const d of [t.period.from, t.period.to]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(d)))
      throw new MoneyError("INVALID_PERIOD");
  }
  if (Date.parse(t.period.from) > Date.parse(t.period.to))
    throw new MoneyError("PERIOD_ORDER");
  return true;
}

export type ProgressResult = {
  /** الفرق (فعلي − هدف). سالب يعني تأخر. */
  varianceMinor: string;
  /** نسبة الإنجاز بالأساس. */
  attainmentBasisPoints: number;
  onTrack: boolean;
};

export function targetProgress(input: {
  target: Target;
  actualMinor: string;
}): ProgressResult {
  assertTarget(input.target);
  if (!/^-?\d+$/.test(input.actualMinor)) throw new MoneyError("INVALID_ACTUAL");
  const target = BigInt(input.target.targetMinor);
  const actual = BigInt(input.actualMinor);
  if (target === BigInt(0)) throw new MoneyError("ZERO_TARGET");
  const variance = actual - target;
  // attainment = actual/target * 10000, HALF_UP (supports negative)
  const num = actual * BigInt(10000);
  const q = num / target;
  const r = num % target;
  const bp =
    (q < BigInt(0) ? -r : r) * BigInt(2) >= (target < BigInt(0) ? -target : target)
      ? q + (num < BigInt(0) ? BigInt(-1) : BigInt(1))
      : q;
  return {
    varianceMinor: variance.toString(),
    attainmentBasisPoints: Number(bp),
    onTrack: variance >= BigInt(0),
  };
}

// ─────────────────────────────────────────────────────────────
// لا خلط بين السيولة والربح
// ─────────────────────────────────────────────────────────────

export type FinanceView = {
  /** النقد المتاح (سيولة). */
  cashMinor: string;
  /** الربح المحاسبي (استحقاق). */
  profitMinor: string | null;
  currency: string;
  asOf: string;
};

/**
 * يحذر صراحةً أن السيولة والربح مقياسان مختلفان، ويصف فرقهما.
 * يمنع استنتاج "خسارة" من نقص السيولة أو العكس.
 */
export function analyzeLiquidityVsProfit(v: FinanceView): {
  cashMinor: string;
  profitMinor: string | null;
  /** تحذير صريح عند التباس محتمل. */
  warning: string | null;
  /** لا يجوز اعتبار نقص النقد خسارة. */
  cashIsNotProfit: true;
} {
  if (!/^-?\d+$/.test(v.cashMinor)) throw new MoneyError("INVALID_CASH");
  if (v.profitMinor !== null && !/^-?\d+$/.test(v.profitMinor))
    throw new MoneyError("INVALID_PROFIT");
  const cashNegative = BigInt(v.cashMinor) < BigInt(0);
  const profitNegative =
    v.profitMinor !== null && BigInt(v.profitMinor) < BigInt(0);
  let warning: string | null = null;
  if (cashNegative && profitNegative === false)
    warning = "نقص السيولة لا يعني خسارة محاسبية؛ راجع جدول الاستحقاقات.";
  if (!cashNegative && profitNegative)
    warning = "الربح سالب رغم توفر النقد؛ راجع التكاليف المتكبدة غير المسددة.";
  return {
    cashMinor: v.cashMinor,
    profitMinor: v.profitMinor,
    warning,
    cashIsNotProfit: true,
  };
}

// ─────────────────────────────────────────────────────────────
// أسباب الخسارة — تحليل فروق مدعوم
// ─────────────────────────────────────────────────────────────

export type LossDriver = {
  /** التصنيف. */
  kind: "discount" | "returns" | "cost-overrun" | "fx" | "unknown-cost";
  amountMinor: string;
  evidenceRefs: readonly string[];
};

/**
 * يفسّر الخسارة من فروق مدعومة فقط. أي مكوّن بلا دليل يُرفض.
 * لا يدّعي تفسيراً كاملاً إن لم تغطِّ المكوّنات كامل الفرق.
 */
export function explainLoss(input: {
  currency: string;
  totalLossMinor: string;
  drivers: readonly LossDriver[];
}): {
  explainedMinor: string;
  unexplainedMinor: string;
  fullyExplained: boolean;
  drivers: readonly LossDriver[];
} {
  if (!/^\d+$/.test(input.totalLossMinor))
    throw new MoneyError("INVALID_AMOUNT");
  let explained = BigInt(0);
  for (const d of input.drivers) {
    if (d.evidenceRefs.length === 0)
      throw new MoneyError(`UNSUPPORTED_DRIVER:${d.kind}`);
    if (!/^\d+$/.test(d.amountMinor)) throw new MoneyError("INVALID_AMOUNT");
    explained += BigInt(d.amountMinor);
  }
  const total = BigInt(input.totalLossMinor);
  const unexplained = total > explained ? total - explained : BigInt(0);
  return {
    explainedMinor: explained.toString(),
    unexplainedMinor: unexplained.toString(),
    fullyExplained: unexplained === BigInt(0),
    drivers: input.drivers,
  };
}
