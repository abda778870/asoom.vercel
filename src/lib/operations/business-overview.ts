/** Read-only daily advisor projection. Periods refer to order cohorts, not invented delivery timestamps. */
import { actionableRecommendations } from "./actionable-advisor";
import type { State } from "./store";
import type { Profile } from "../domain";
import { advancedFacts } from "./advanced";
import { exact, display } from "./service";
import { money } from "../v2/exact-money";
import {
  assertPeriod,
  inPeriod,
  describeSales,
} from "../v2/advisor/a1-descriptive";
import { assessDataQuality } from "../v2/advisor/a0-quality";
import { buildReport } from "../v2/advisor/a6-reports";
export function businessOverview(
  source: State,
  actor: Profile,
  period: { from: string; to: string },
) {
  if (!actor.active || actor.role !== "admin") throw Error("FORBIDDEN");
  assertPeriod(period);
  const s = structuredClone(source);
  const days =
    Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86400000) +
    1;
  if (days > 3660) throw Error("PERIOD_TOO_WIDE");
  const previous = {
    from: new Date(Date.parse(period.from) - days * 86400000)
      .toISOString()
      .slice(0, 10),
    to: new Date(Date.parse(period.from) - 86400000).toISOString().slice(0, 10),
  };
  const format = (currency: string, n: bigint) =>
    (n < BigInt(0) ? "−" : "") +
    display(money(currency, n < BigInt(0) ? -n : n));
  const orders = s.data.orders.filter((o) => o.status !== "cancelled");
  function aggregate(p: typeof period) {
    const grouped = new Map<
      string,
      {
        orders: number;
        approved: bigint;
        paid: bigint;
        revenue: bigint;
        refunds: bigint;
        knownMargin: bigint;
        unknown: number;
      }
    >();
    const selected = orders.filter((o) => inPeriod(o.createdAt, p));
    for (const o of selected) {
      const f = s.flows[o.id];
      const reliable = !!f && !s.originalConflicts?.includes(o.id);
      const facts = reliable ? advancedFacts(s, o.id) : null;
      const row = grouped.get(o.currency) || {
        orders: 0,
        approved: BigInt(0),
        paid: BigInt(0),
        revenue: BigInt(0),
        refunds: BigInt(0),
        knownMargin: BigInt(0),
        unknown: 0,
      };
      row.orders++;
      if (reliable && f.approved)
        row.approved += BigInt(f.price.netTotal.minor);
      row.paid += s.data.payments
        .filter((x) => x.orderId === o.id)
        .reduce(
          (n, x) => n + BigInt(exact(o.currency, x.amount).minor),
          BigInt(0),
        );
      row.revenue += BigInt(facts?.revenue || "0");
      row.refunds += BigInt(facts?.refunds || "0");
      if (!facts || facts.profit === null) row.unknown++;
      else row.knownMargin += BigInt(facts.profit);
      grouped.set(o.currency, row);
    }
    return { selected, grouped };
  }
  const current = aggregate(period),
    prior = aggregate(previous);
  const rows = current.selected.map((o) => ({
    currency: o.currency,
    amountMinor:
      s.flows[o.id] && !s.originalConflicts?.includes(o.id)
        ? advancedFacts(s, o.id).revenue
        : "0",
    at: o.createdAt,
    customerId: o.customerId,
    productId: o.id,
  }));
  // Never rank incomparable currencies against one another.
  const topCustomers = [...new Set(rows.map((r) => r.currency))].flatMap(
    (currency) =>
      describeSales(
        rows.filter((r) => r.currency === currency),
        period,
      ).topCustomers,
  );
  const quality = assessDataQuality({
    rows: current.selected.map((o) => ({
      ref: o.id,
      costMinor: o.cost === null ? null : exact(o.currency, o.cost).minor,
      currency: o.currency,
      legacySource: !s.flows[o.id]?.approved,
      tagged: !!s.flows[o.id]?.approved,
      reconciled:
        !!s.flows[o.id]?.approved && !s.originalConflicts?.includes(o.id),
    })),
  });
  const alerts = current.selected.flatMap((o) => {
    const f = s.flows[o.id];
    if (s.originalConflicts?.includes(o.id))
      return [
        {
          orderId: o.id,
          number: o.number,
          kind: "quality",
          reason:
            "تغيّر سجل الطلب الأصلي بعد تسعيره؛ استُبعد الاعتماد والتسليم والهامش من الملخص حتى المراجعة.",
          destination: "pricing",
        },
      ];
    if (!f)
      return [
        {
          orderId: o.id,
          number: o.number,
          kind: "quality",
          reason: "سجل قديم لم تكتمل مراجعته؛ لا نفترض اعتمادًا أو تسليمًا.",
          destination: "pricing",
        },
      ];
    const notes = [];
    if (!f.approved)
      notes.push({
        kind: "pricing",
        reason: "فاتورة لم تعتمد بعد.",
        destination: "pricing",
      });
    if (f.transfers.some((t) => t.state === "submitted"))
      notes.push({
        kind: "collection",
        reason: "إثبات حوالة ينتظر المطابقة؛ ليس تحصيلاً.",
        destination: "transfers",
      });
    if (o.cost === null)
      notes.push({
        kind: "cost",
        reason: "تكلفة المورد مجهولة؛ الربح غير مؤكد.",
        destination: "purchase",
      });
    if (f.parcels.some((p) => p.stage !== "delivered" && !p.tracking))
      notes.push({
        kind: "shipping",
        reason: "طرد غير مسلم دون رقم تتبع.",
        destination: "shipping",
      });
    if (f.returns.some((r) => r.state !== "settled"))
      notes.push({
        kind: "returns",
        reason: "مرتجع بانتظار المراجعة أو تسوية حق العميلة.",
        destination: "returns",
      });
    return notes.map((n) => ({ ...n, orderId: o.id, number: o.number }));
  });
  const totals = [
    ...new Set([...current.grouped.keys(), ...prior.grouped.keys()]),
  ].map((currency) => {
    const r = current.grouped.get(currency) || {
      orders: 0,
      approved: BigInt(0),
      paid: BigInt(0),
      revenue: BigInt(0),
      refunds: BigInt(0),
      knownMargin: BigInt(0),
      unknown: 0,
    };
    const old = prior.grouped.get(currency);
    return {
      currency,
      orders: r.orders,
      approved: format(currency, r.approved),
      collected: format(currency, r.paid),
      delivered: format(currency, r.revenue),
      refunds: format(currency, r.refunds),
      knownMargin: format(currency, r.knownMargin),
      incompleteMargin: r.unknown,
      previousDelivered: format(currency, old?.revenue || BigInt(0)),
      delta: format(currency, r.revenue - (old?.revenue || BigInt(0))),
    };
  });
  const report = buildReport({
    title: "ملخص المستشار — دفعات الطلبات حسب تاريخ الإنشاء",
    generatedAt: new Date().toISOString(),
    facts: [...current.grouped].flatMap(([currency, r]) => [
      {
        metricId: "revenue",
        label: "إيراد مسلم لطلبات الفترة بأصغر وحدة نقدية",
        valueMinor: r.revenue.toString(),
        currency,
        source: "approved invoice + actual persisted fulfillment",
      },
      {
        metricId: "receipts",
        label: "تحصيل معتمد لطلبات الفترة بأصغر وحدة نقدية",
        valueMinor: r.paid.toString(),
        currency,
        source: "original confirmed payments",
      },
    ]),
  });
  return {
    period,
    recommendations: actionableRecommendations(s, period),
    previous,
    totals,
    quality,
    alerts,
    topCustomers: topCustomers
      .filter((c) => BigInt(c.totalMinor) > BigInt(0))
      .map((c) => ({
        name:
          s.data.customers.find((x) => x.id === c.customerId)?.name || "عميلة",
        revenue: format(c.currency, BigInt(c.totalMinor)),
      })),
    report,
    note: "الفترة تحدد الطلبات بحسب تاريخ إنشائها؛ مبالغها تعكس آخر تحصيل وتسليم موثق، وليست حركة يومية بتاريخ التسليم. العملات منفصلة، والهوامش غير المكتملة مستبعدة من الجزء المعروف. السجلات القديمة غير المراجعة تُعدّ ويُعرض تحصيلها الأصلي دون افتراض اعتماد أو تسليم. فحوص الجودة مؤشرات اكتمال وليست تدقيقًا محاسبيًا مستقلاً. وصف للبيانات لا تنبؤ ولا تنفيذ تلقائي.",
  };
}
