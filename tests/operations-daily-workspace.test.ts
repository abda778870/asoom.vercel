import test from "node:test";
import assert from "node:assert/strict";
import { createSalesFixture } from "./fixtures/sales";
import {
  newFlow,
  executeEngine,
  panelFor,
} from "../src/lib/operations/service";
import type { State } from "../src/lib/operations/store";
import {
  supplierBatchCandidates,
  supplierBatchPreview,
  settleSupplierBatch,
} from "../src/lib/operations/supplier-batch";
import { businessOverview } from "../src/lib/operations/business-overview";
import { computeMargin } from "../src/lib/v2/advisor/a2-margin";
import { money } from "../src/lib/v2/exact-money";
function fixture() {
  const data = createSalesFixture(),
    actor = data.profiles[0],
    base = data.orders[0];
  data.orders = [0, 1].map((i) => ({
    ...base,
    id: "batch-order-" + i,
    number: 2000 + i,
    cost: null,
    createdAt: "2026-11-10T10:00:00Z",
    total: 50,
    quantity: 2,
    currency: "SAR" as const,
    pricingMode: "per_item" as const,
    items: [
      {
        name: "منتج " + i,
        quantity: 1,
        unitPrice: 40,
        details: "المقاس: M · اللون: Black",
      },
      { name: "خدمة", quantity: 1, unitPrice: 10, details: "" },
    ],
  }));
  data.payments = [];
  const s: State = {
    revision: 1,
    data,
    grants: [],
    flows: Object.fromEntries(data.orders.map((o) => [o.id, newFlow(o)])),
  };
  for (const o of data.orders) {
    const f = s.flows[o.id];
    executeEngine(s, actor, {
      orderId: o.id,
      section: "pricing",
      revision: "1",
      actionId: "invoice.line:" + f.lines[1].lineId,
      values: { feeClass: "service", discountKind: "none", discountValue: "0" },
    });
    executeEngine(s, actor, {
      orderId: o.id,
      section: "pricing",
      revision: "1",
      actionId: "invoice.approve",
      values: { reason: "اعتماد اصطناعي لاختبار المطابقة" },
    });
    f.reservations.push({
      id: "r-" + o.id,
      groupId: f.group.id,
      customerId: o.customerId,
      sku: f.lines[0].lineId,
      lineId: f.lines[0].lineId,
      reservedQuantity: 1,
      purchasedQuantity: 1,
      state: "purchased",
      revision: 1,
      createdAt: o.createdAt,
    });
    f.parcels.push({
      id: "p-" + o.id,
      orderId: o.id,
      lineId: f.lines[0].lineId,
      reservationId: "r-" + o.id,
      quantity: 1,
      deliveredQuantity: 1,
      damagedQuantity: 0,
      missingQuantity: 0,
      stage: "delivered",
    });
    f.fulfilledFees = {
      [f.lines[1].lineId]: {
        at: o.createdAt,
        by: actor.id,
        reference: "fee-" + o.id,
      },
    };
  }
  return { s, actor };
}
test("daily supplier batch: multi-owner exact coupon/shared allocation, product-only purchase requirement, no invoice rewrites, atomic rejection", () => {
  const { s, actor } = fixture();
  const candidates = supplierBatchCandidates(s, actor);
  assert.equal(
    candidates.orders.length,
    2,
    "service fees do not require impossible product reservations",
  );
  const input = {
    revision: "1",
    currency: "SAR",
    reference: "SYNTHETIC-SUPPLIER-BATCH",
    total: "89.99",
    coupon: "10.01",
    shared: "3.01",
    lines: candidates.orders.flatMap((o, i) =>
      o.lines.map((l, n) => ({
        orderId: o.orderId,
        lineId: l.lineId,
        amount: n === 0 ? (i === 0 ? "40" : "60") : "0",
      })),
    ),
  };
  const before = JSON.stringify(s);
  const preview = supplierBatchPreview(s, actor, input);
  assert.equal(JSON.stringify(s), before, "preview never saves costs");
  assert.equal(
    preview.allocations.reduce((n, o) => n + BigInt(o.couponMinor), BigInt(0)),
    BigInt(1001),
  );
  assert.equal(
    preview.allocations.reduce((n, o) => n + BigInt(o.sharedMinor), BigInt(0)),
    BigInt(301),
  );
  assert.throws(
    () => settleSupplierBatch(s, actor, { ...input, total: "90" }),
    /MISMATCH/,
  );
  assert.equal(JSON.stringify(s), before);
  const result = settleSupplierBatch(s, actor, input);
  assert.equal(result.confirmed, true);
  assert.equal(
    s.data.orders.reduce((n, o) => n + Math.round(o.cost! * 100), 0),
    9300,
  );
  assert.ok(s.data.orders.every((o) => o.total === 50));
  assert.ok(
    Object.values(s.flows).every((f) => f.document?.order.total === 50),
  );
  assert.equal(s.advanced?.settlements.length, 2);
  assert.throws(() => settleSupplierBatch(s, actor, input));
  assert.equal(
    s.data.payments.length,
    0,
    "supplier matching must not manufacture customer money",
  );
});
test("advisor uses real cohorts, isolates currencies, exposes unknown cost and signed losses; pure read, no marketing/finance actions", () => {
  const { s, actor } = fixture();
  s.data.orders[0].cost = 70;
  s.data.orders[1].currency = "USD";
  s.flows[s.data.orders[1].id] = newFlow(s.data.orders[1]);
  const before = JSON.stringify(s);
  const result = businessOverview(s, actor, {
    from: "2026-11-01",
    to: "2026-11-28",
  });
  assert.equal(JSON.stringify(s), before);
  assert.equal(result.totals.length, 2);
  assert.equal(
    result.totals.find((r) => r.currency === "SAR")?.knownMargin,
    "−20.00 SAR",
  );
  assert.equal(
    result.totals.find((r) => r.currency === "USD")?.incompleteMargin,
    1,
  );
  assert.equal(result.quality.counts.unknownCost, 1);
  assert.ok(result.alerts.some((a) => a.kind === "pricing"));
  assert.equal(result.previous.to, "2026-10-31");
  assert.throws(
    () =>
      businessOverview(
        s,
        { ...actor, role: "staff" },
        { from: "2026-11-01", to: "2026-11-28" },
      ),
    /FORBIDDEN/,
  );
  const margin = computeMargin({
    currency: "SAR",
    netRevenue: money("SAR", BigInt(5000)),
    cost: money("SAR", BigInt(7000)),
  });
  assert.equal(margin.status, "known");
  if (margin.status === "known") {
    assert.equal(margin.marginMinor, "-2000");
    assert.equal(margin.marginBasisPoints, -4000);
    assert.equal(margin.maxSafeDiscountBasisPoints, 0);
  }
  assert.doesNotThrow(() => panelFor(s, actor, s.data.orders[0].id, "advisor"));
});
test("manual assistant progress/edit/remove persist in existing flow without declaring a supplier purchase", () => {
  const { s, actor } = fixture(),
    o = s.data.orders[0],
    f = s.flows[o.id];
  const run = (actionId: string, values: Record<string, string>) =>
    executeEngine(s, actor, {
      orderId: o.id,
      section: "purchase",
      revision: String(s.revision),
      actionId,
      values,
    });
  run("assistant.add", { sku: "MANUAL-1", title: "عنصر يدوي", quantity: "2" });
  const item = f.list.items[0];
  run("assistant.edit:" + item.itemId, {
    sku: "MANUAL-1",
    title: "عنصر مراجع",
    quantity: "3",
  });
  run("assistant.progress", {
    state: "checkout-unknown",
    step: "لم يصل تأكيد من المورد؛ أراجع الحساب يدويًا",
  });
  assert.equal(f.purchaseProgress?.state, "checkout-unknown");
  assert.equal(f.list.items[0].quantity, 3);
  assert.throws(() =>
    run("assistant.progress", {
      state: "order-confirmed",
      step: "cannot self approve checkout through progress",
    }),
  );
  assert.equal(f.reservations[0].purchasedQuantity, 1);
  run("assistant.remove:" + item.itemId, {});
  assert.equal(f.list.items.length, 0);
});

test("A2 scenario is scoped and read-only with explicit unknown-cost fallback", async () => {
  const { advisorScenario } =
    await import("../src/lib/operations/advisor-scenario");
  const { s, actor } = fixture();
  const id = s.data.orders[0].id;
  assert.equal(advisorScenario(s, actor, id, 1000).available, false);
  s.data.orders[0].cost = 40;
  const before = JSON.stringify(s);
  const result = advisorScenario(s, actor, id, 1000);
  assert.equal(result.available, true);
  if (result.available) {
    assert.equal(result.result, "45.00 SAR");
    assert.equal(result.margin, "5.00 SAR");
    assert.equal(result.safeBasisPoints, 2000);
  }
  assert.equal(JSON.stringify(s), before);
  assert.throws(() => advisorScenario(s, actor, id, 10001));
  assert.throws(
    () => advisorScenario(s, { ...actor, role: "staff" }, id, 0),
    /FORBIDDEN/,
  );
});

test("advisor legacy cohort counts confirmed original receipts without fabricating approval, fulfillment or profit; cancelled orders excluded", () => {
  const { s, actor } = fixture();
  const legacy = s.data.orders[0];
  delete s.flows[legacy.id];
  s.data.payments.push({
    id: "original-payment",
    orderId: legacy.id,
    amount: 20,
    createdAt: legacy.createdAt,
    createdBy: actor.id,
  });
  s.data.orders[1].status = "cancelled";
  const before = JSON.stringify(s);
  const r = businessOverview(s, actor, {
    from: "2026-11-01",
    to: "2026-11-28",
  });
  assert.equal(r.totals[0].orders, 1);
  assert.equal(r.totals[0].collected, "20.00 SAR");
  assert.equal(r.totals[0].approved, "0.00 SAR");
  assert.equal(r.totals[0].delivered, "0.00 SAR");
  assert.equal(r.totals[0].incompleteMargin, 1);
  assert.ok(
    r.alerts.some((a) => a.orderId === legacy.id && a.kind === "quality"),
  );
  assert.equal(JSON.stringify(s), before);
});

test("A2 safe discount cannot round above break-even for small margins", async () => {
  const { simulateScenarios } = await import("../src/lib/v2/advisor/a2-margin");
  const input = {
    currency: "SAR",
    netRevenue: money("SAR", BigInt(60000)),
    cost: money("SAR", BigInt(59990)),
  };
  const m = computeMargin(input);
  assert.equal(m.status, "known");
  if (m.status !== "known") return;
  assert.equal(m.marginBasisPoints, 2);
  assert.equal(m.maxSafeDiscountBasisPoints, 1);
  assert.ok(
    BigInt(
      simulateScenarios({
        ...input,
        scenarios: [
          {
            label: "safe",
            extraDiscountBasisPoints: m.maxSafeDiscountBasisPoints,
          },
        ],
      })[0].resultingMarginMinor,
    ) >= BigInt(0),
  );
});

test("advisor and batch cannot treat stale original-table pricing as reconciled evidence", async () => {
  const { s, actor } = fixture();
  const o = s.data.orders[0];
  s.originalConflicts = [o.id];
  o.cost = 40;
  const r = businessOverview(s, actor, {
    from: "2026-11-01",
    to: "2026-11-28",
  });
  assert.equal(r.totals[0].knownMargin, "0.00 SAR");
  assert.equal(r.totals[0].incompleteMargin, 2);
  assert.ok(r.alerts.some((a) => a.orderId === o.id && a.kind === "quality"));
  const { advisorScenario } =
    await import("../src/lib/operations/advisor-scenario");
  assert.throws(() => advisorScenario(s, actor, o.id, 0), /REVIEW_REQUIRED/);
  o.cost = null;
  assert.equal(
    supplierBatchCandidates(s, actor).orders.some((x) => x.orderId === o.id),
    false,
  );
});
