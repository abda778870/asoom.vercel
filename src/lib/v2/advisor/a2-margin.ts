/**
 * A2 — الهامش والمحاكاة (حد خصم حسابي ومحاكاة سيناريوهات).
 *
 * قيود إلزامية:
 *  - التكلفة المجهولة NULL ⇒ لا ربح ولا حد خصم مضمون (لا يُفترض صفر).
 *  - الحساب HALF_UP بدقة العملة، ويُعلن التقريب.
 *  - المحاكاة للقراءة فقط: لا تعديل آلي لأي سعر أو خصم.
 */
import {
  type ExactMoney,
  MoneyError,
  money,
  units,
  roundRatio,
} from "../exact-money";
import { currencyExponent, DISCOUNT_ROUNDING } from "../financial-policy";

export type MarginInput = {
  currency: string;
  netRevenue: ExactMoney;
  /** تكلفة قد تكون مجهولة. */
  cost: ExactMoney | null;
};

export type MarginResult =
  | {
      status: "known";
      /** هامش الوحدة النقدية (إيراد − تكلفة). */
      marginMinor: string;
      /** نسبة الهامش بالأساس؛ سالبة عند الخسارة، 10000 = 100%. */
      marginBasisPoints: number;
      /** حد الخصم الآمن بالأساس قبل الوصول لهامش صفر. */
      maxSafeDiscountBasisPoints: number;
    }
  | { status: "unknown-cost"; reason: "cost-null" }
  | { status: "non-positive-revenue"; reason: "revenue<=0" };

/**
 * يحسب الهامش وحد الخصم الحسابي الآمن. لا يقترح خصماً ولا يطبّقه.
 * حد الخصم = نسبة الهامش (كسر من الإيراد يمكن خصمه حتى يصبح الربح صفراً).
 */
export function computeMargin(input: MarginInput): MarginResult {
  currencyExponent(input.currency);
  if (input.netRevenue.currency !== input.currency)
    throw new MoneyError("MIXED_CURRENCIES");
  const rev = units(input.netRevenue.minor);
  if (rev <= BigInt(0))
    return { status: "non-positive-revenue", reason: "revenue<=0" };
  if (input.cost === null)
    return { status: "unknown-cost", reason: "cost-null" };
  if (input.cost.currency !== input.currency)
    throw new MoneyError("MIXED_CURRENCIES");

  const cost = units(input.cost.minor);
  const margin = rev - cost;
  // basis points = margin / revenue * 10000, HALF_UP
  const bp = Number(
    (margin < BigInt(0) ? -BigInt(1) : BigInt(1)) *
      roundRatio(
        (margin < BigInt(0) ? -margin : margin) * BigInt(10000),
        rev,
        DISCOUNT_ROUNDING,
      ),
  );
  // A displayed HALF_UP ratio may round UP past break-even. A safe discount
  // is conservative at whole-basis-point precision; never round it upward.
  return {
    status: "known",
    marginMinor: margin.toString(),
    marginBasisPoints: bp,
    maxSafeDiscountBasisPoints:
      margin > BigInt(0) ? Number((margin * BigInt(10000)) / rev) : 0,
  };
}

export type Scenario = {
  label: string;
  /** خصم إضافي مفترض على الإيراد (baseline 0..10000). */
  extraDiscountBasisPoints: number;
};

export type ScenarioResult = {
  label: string;
  resultingRevenue: ExactMoney;
  resultingMarginMinor: string;
  profitable: boolean;
};

/**
 * محاكاة سيناريوهات خصم على مدخلات معروفة. لا تعدّل شيئاً.
 * ترفض أي سيناريو عندما تكون التكلفة مجهولة.
 */
export function simulateScenarios(input: {
  currency: string;
  netRevenue: ExactMoney;
  cost: ExactMoney | null;
  scenarios: readonly Scenario[];
}): ScenarioResult[] {
  currencyExponent(input.currency);
  if (input.cost === null) throw new MoneyError("UNKNOWN_COST");
  if (
    input.netRevenue.currency !== input.currency ||
    input.cost.currency !== input.currency
  )
    throw new MoneyError("MIXED_CURRENCIES");
  const rev = units(input.netRevenue.minor);
  const cost = units(input.cost.minor);

  return input.scenarios.map((s) => {
    if (
      !Number.isSafeInteger(s.extraDiscountBasisPoints) ||
      s.extraDiscountBasisPoints < 0 ||
      s.extraDiscountBasisPoints > 10000
    )
      throw new MoneyError("INVALID_SCENARIO");
    const newRev = roundRatio(
      rev * BigInt(10000 - s.extraDiscountBasisPoints),
      BigInt(10000),
      DISCOUNT_ROUNDING,
    );
    const margin = newRev - cost;
    return {
      label: s.label,
      resultingRevenue: money(input.currency, newRev),
      resultingMarginMinor: margin.toString(),
      profitable: margin > BigInt(0),
    };
  });
}
