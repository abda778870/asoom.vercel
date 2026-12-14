/** Explainable recommendations with source and next action, never autonomous financial decisions. */
import type { State } from "./store";
import { computeMargin } from "../v2/advisor/a2-margin";
import { exact } from "./service";
import { assertPeriod, inPeriod } from "../v2/advisor/a1-descriptive";
export function actionableRecommendations(
  state: State,
  period: { from: string; to: string },
) {
  // Preserve existing direct callers using ISO instants as well as date cohorts.
  assertPeriod({ from: period.from.slice(0, 10), to: period.to.slice(0, 10) });
  if (
    !Number.isFinite(Date.parse(period.from)) ||
    !Number.isFinite(Date.parse(period.to)) ||
    Date.parse(period.from) > Date.parse(period.to)
  )
    throw Error("INVALID_PERIOD");
  const recommendations: {
    id: string;
    title: string;
    reason: string;
    action: string;
    href: string;
    scope: string;
  }[] = [];
  const orders = state.data.orders.filter(
    (o) => o.status !== "cancelled" && inPeriod(o.createdAt, period),
  );
  for (const o of orders) {
    const f = state.flows[o.id],
      scope = `الطلب #AS-${o.number} · ${o.currency}`;
    if (!f || state.originalConflicts?.includes(o.id)) continue;
    if (o.cost === null) {
      recommendations.push({
        id: o.id + ":cost",
        title: "أكملي التكلفة قبل عرض خصم",
        reason: "تكلفة المورد غير مسجلة؛ أي حد ربح أو خصم سيكون غير موثوق.",
        action: "طابقي فاتورة المورد وثبتي التكلفة الفعلية أولًا.",
        href: "/?workspace=purchase&order=" + encodeURIComponent(o.id),
        scope,
      });
      continue;
    }
    const m = computeMargin({
      currency: o.currency,
      netRevenue: f.price.netTotal,
      cost: exact(o.currency, o.cost),
    });
    if (m.status !== "known") continue;
    if (BigInt(m.marginMinor) <= BigInt(0))
      recommendations.push({
        id: o.id + ":loss",
        title: "راجعي تسعير الطلبات القادمة المشابهة",
        reason:
          "الصافي الحالي لا يتجاوز التكلفة المسجلة. هذا حساب على الطلب، وليس إثبات ربح محقق.",
        action:
          "راجعي الصرف والشحن وسياسة الربح للطلبات الجديدة؛ لا تعيدي كتابة الفاتورة المعتمدة.",
        href: "/?workspace=pricing&order=" + encodeURIComponent(o.id),
        scope,
      });
    else
      recommendations.push({
        id: o.id + ":discount",
        title: "اختبري الخصم قبل تقديمه",
        reason: `حد الوصول الحسابي إلى هامش صفر ${(m.maxSafeDiscountBasisPoints / 100).toFixed(2)}% من الصافي الحالي، قبل أي تكلفة إضافية أو مرتجعات. ليس خصمًا موصى بتطبيقه.`,
        action:
          "اختاري خصمًا أقل يحفظ الربح المطلوب، ثم راجعي محاكاة الهامش دون تنفيذ.",
        href: "/?workspace=advisor&order=" + encodeURIComponent(o.id),
        scope,
      });
  }
  const groups = new Map<string, Set<string>>();
  for (const o of orders) {
    if (!state.flows[o.id]?.approved || state.originalConflicts?.includes(o.id))
      continue;
    const key = o.customerId + ":" + o.currency;
    const g = groups.get(key) || new Set<string>();
    g.add(o.id);
    groups.set(key, g);
  }
  for (const [key, ids] of groups)
    if (ids.size >= 2) {
      const o = orders.find((x) => ids.has(x.id))!;
      const customer = state.data.customers.find((c) => c.id === o.customerId);
      recommendations.push({
        id: key + ":repeat",
        title: "راجعي فرصة الاحتفاظ بعميلة متكررة",
        reason: `للعميلة ${customer?.name || "المحددة"} ${ids.size} طلبات معتمدة في الفترة بعملة ${o.currency}. هذا نشاط مسجل، لا توقع شراء جديد.`,
        action:
          "راجعي جودة التسليم والتحصيل قبل اقتراح عرض، واحصلي على موافقة التسويق قبل مشاركة حملة.",
        href: "/?workspace=advisor&order=" + encodeURIComponent(o.id),
        scope: "طلبات الفترة فقط؛ لا نقارن العملات",
      });
    }
  return recommendations.slice(0, 40);
}
