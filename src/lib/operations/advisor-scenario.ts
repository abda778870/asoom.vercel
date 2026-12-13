import type { State } from "./store";
import type { Profile } from "../domain";
import { getOrder, exact } from "./service";
import { computeMargin, simulateScenarios } from "../v2/advisor/a2-margin";
import { formatExact } from "./format-exact";
/** Pure, permission-scoped hypothetical calculation; no change to invoice, discount, cost or campaign. */
export function advisorScenario(
  s: State,
  p: Profile,
  orderId: string,
  bps: number,
) {
  if (!p.active || p.role !== "admin") throw Error("FORBIDDEN");
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000)
    throw Error("INVALID_SCENARIO");
  if (s.originalConflicts?.includes(orderId))
    throw Error("ORIGINAL_ORDER_CHANGED_REVIEW_REQUIRED");
  const { order: o, flow: f } = getOrder(s, orderId);
  if (o.cost === null)
    return {
      available: false as const,
      reason:
        "تكلفة المورد مجهولة؛ لا يمكن حساب هامش أو حد خصم آمن. ثبتي التكلفة أولًا.",
    };
  const cost = exact(o.currency, o.cost),
    margin = computeMargin({
      currency: o.currency,
      netRevenue: f.price.netTotal,
      cost,
    });
  const result = simulateScenarios({
    currency: o.currency,
    netRevenue: f.price.netTotal,
    cost,
    scenarios: [{ label: "خصم إضافي افتراضي", extraDiscountBasisPoints: bps }],
  })[0];
  return {
    available: true as const,
    baseline: formatExact(o.currency, f.price.netTotal.minor),
    cost: formatExact(o.currency, cost.minor),
    result: formatExact(o.currency, result.resultingRevenue.minor),
    margin: formatExact(o.currency, result.resultingMarginMinor),
    safeBasisPoints:
      margin.status === "known" ? margin.maxSafeDiscountBasisPoints : 0,
    note: "محاكاة حسابية على صافي الطلب وتكلفته المسجلة؛ ليست ربحًا محققًا ولا توصية خصم أو اعتمادًا. HALF_UP بدقة العملة، دون تعديل أي سجل.",
  };
}
