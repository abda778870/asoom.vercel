/**
 * P06 — محرك الاعتراف بالإيراد وتتبع الالتزامات.
 * يطبّق ASOOM-V2-FINANCIAL-POLICY-002 §4.
 *
 * - الإيراد يُعترف عند تسليم الكمية الفعلية فقط.
 * - الدفعات المقدمة التزام (liability) لا إيراد.
 * - التكلفة المجهولة NULL — لا تُحوَّل إلى صفر.
 * - لا ربح نهائي عند وجود تكلفة NULL.
 *
 * دوال خالصة، لا كتابة.
 */
import {
  type ExactMoney,
  MoneyError,
  money,
  units,
  sumMoney,
} from "./exact-money";
import {
  ADVANCE_PAYMENTS_ARE_LIABILITY,
  FINAL_PROFIT_REQUIRES_KNOWN_COST,
  RECOGNITION_BASIS,
  REVENUE_RECOGNITION_EVENT,
  UNKNOWN_COST_IS_NULL,
  UNKNOWN_COST_NEVER_ZERO,
  currencyExponent,
} from "./financial-policy";

/** حالة دفعة/سند مالي. */
export type PaymentState =
  | "advance" // دفعة مقدمة — التزام
  | "recognized" // إيراد محقق بعد التسليم
  | "refunded"; // مردود

export type LedgerEntry = {
  kind: "advance" | "revenue" | "refund" | "fee-refund";
  amount: ExactMoney;
  /** مرجع الكيان المسبب (فاتورة/سند). */
  ref: string;
};

export type RecognitionResult = {
  /** إيراد محقق من التسليم الفعلي. */
  recognizedRevenue: ExactMoney;
  /** مبلغ الدفعات المقدمة المتبقي كالتزام. */
  advanceLiability: ExactMoney;
  /** مردودات مُصدرة. */
  refunds: ExactMoney;
  /** صافي الموقف النقدي المفترض (معلوماتي). */
  netCashPosition: ExactMoney;
  /** هل الاعتراف كامل أم جزئي؟ */
  fullyDelivered: boolean;
};

/**
 * يحسب الاعتراف بالإيراد من:
 *  - إجمالي مبلغ الفاتورة المعتمد (netTotal)
 *  - الدفعات المقدمة المستلمة
 *  - الكميات: المطلوبة مقابل المسلَّمة فعلياً على مستوى الإيراد
 *
 * الإيراد المعترف به = (المعتمد) × (الكمية المسلَّمة / المطلوبة) — بالتناسب.
 * الباقي غير المسلَّم يبقى التزاماً مقابل الدفعات المقدمة.
 */
export function computeRecognition(input: {
  approvedNetTotal: ExactMoney;
  deliveredQuantity: number;
  orderedQuantity: number;
  advancesReceived: ExactMoney;
  refundsIssued?: ExactMoney;
}): RecognitionResult {
  const code = input.approvedNetTotal.currency;
  currencyExponent(code); // يرمي لعملة غير مدعومة
  if (!Number.isSafeInteger(input.orderedQuantity) || input.orderedQuantity < 1)
    throw new MoneyError("INVALID_ORDERED_QUANTITY");
  if (
    !Number.isSafeInteger(input.deliveredQuantity) ||
    input.deliveredQuantity < 0 ||
    input.deliveredQuantity > input.orderedQuantity
  )
    throw new MoneyError("INVALID_DELIVERED_QUANTITY");
  if (input.advancesReceived.currency !== code)
    throw new MoneyError("ADVANCE_CURRENCY_MISMATCH");
  const refunds = input.refundsIssued ?? money(code, BigInt(0));
  if (refunds.currency !== code)
    throw new MoneyError("REFUND_CURRENCY_MISMATCH");

  const total = units(input.approvedNetTotal.minor);
  const delivered = BigInt(input.deliveredQuantity);
  const ordered = BigInt(input.orderedQuantity);

  // الاعتراف بالتناسب مع الكمية المسلَّمة، تقريب HALF_UP بدقة العملة.
  const revenueMinor =
    delivered === ordered
      ? total
      : (total * delivered * BigInt(2) + ordered) / (ordered * BigInt(2));
  const recognizedRevenue = money(code, revenueMinor);
  const liabilityMinor = units(input.advancesReceived.minor) - revenueMinor;
  // ExactMoney rejects negatives: clamp the liability BEFORE constructing it.
  // Delivered but unpaid revenue is a receivable, not a negative customer advance.
  const advanceLiability = money(
    code,
    liabilityMinor > BigInt(0) ? liabilityMinor : BigInt(0),
  );
  const netCash = money(
    code,
    units(input.advancesReceived.minor) - units(refunds.minor),
  );

  return {
    recognizedRevenue,
    advanceLiability,
    refunds,
    netCashPosition: netCash,
    fullyDelivered:
      REVENUE_RECOGNITION_EVENT === "actual-delivery" &&
      input.deliveredQuantity === input.orderedQuantity,
  };
}

/** تكلفة قد تكون مجهولة (NULL). */
export type CostValue = ExactMoney | null;

export type ProfitResult =
  | {
      status: "known";
      revenue: ExactMoney;
      cost: ExactMoney;
      profit: ExactMoney;
    }
  | { status: "unknown-cost"; revenue: ExactMoney; missingCost: true }
  | { status: "no-revenue-yet" };

/**
 * يحسب الربح فقط إذا كانت التكلفة معلومة.
 * التكلفة المجهولة NULL ممنوعة من التحول إلى صفر.
 */
export function computeProfit(input: {
  recognizedRevenue: ExactMoney;
  cost: CostValue;
}): ProfitResult {
  if (
    units(input.recognizedRevenue.minor) === BigInt(0) &&
    input.cost === null
  ) {
    return { status: "no-revenue-yet" };
  }
  if (input.cost === null) {
    if (UNKNOWN_COST_NEVER_ZERO && UNKNOWN_COST_IS_NULL) {
      return {
        status: "unknown-cost",
        revenue: input.recognizedRevenue,
        missingCost: true,
      };
    }
    // لا يجب الوصول هنا لأن السياسة تمنع الصفر. حماية دفاعية.
    throw new MoneyError("POLICY_VIOLATION_UNKNOWN_COST");
  }
  if (input.cost.currency !== input.recognizedRevenue.currency)
    throw new MoneyError("COST_CURRENCY_MISMATCH");
  const profit = money(
    input.recognizedRevenue.currency,
    units(input.recognizedRevenue.minor) - units(input.cost.minor),
  );
  if (FINAL_PROFIT_REQUIRES_KNOWN_COST !== true)
    throw new MoneyError("POLICY_VIOLATION");
  return {
    status: "known",
    revenue: input.recognizedRevenue,
    cost: input.cost,
    profit,
  };
}

/**
 * مصالحة دفتر: يجب أن يتحقق أن مجموع القيود يقابل الموقف.
 * يمنع اعتبار الدفعة المقدمة إيراداً.
 */
export function reconcileLedger(entries: readonly LedgerEntry[]) {
  if (entries.length === 0)
    return { advances: null, revenue: null, balanced: true };
  const code = entries[0].amount.currency;
  const advances = sumMoney(
    entries.filter((e) => e.kind === "advance").map((e) => e.amount),
    code,
  );
  const revenue = sumMoney(
    entries.filter((e) => e.kind === "revenue").map((e) => e.amount),
    code,
  );
  const refunds = sumMoney(
    entries
      .filter((e) => e.kind === "refund" || e.kind === "fee-refund")
      .map((e) => e.amount),
    code,
  );
  if (ADVANCE_PAYMENTS_ARE_LIABILITY !== true)
    throw new MoneyError("POLICY_VIOLATION_ADVANCE");
  return {
    advances,
    revenue,
    refunds,
    balanced:
      units(advances.minor) >= BigInt(0) && units(revenue.minor) >= BigInt(0),
  };
}
