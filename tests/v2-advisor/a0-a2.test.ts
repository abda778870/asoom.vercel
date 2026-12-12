import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { money, MoneyError } from "../../src/lib/v2/exact-money";
import {
  METRIC_DICTIONARY,
  metricDefinition,
  assessDataQuality,
  assertReadyForAnalysis,
} from "../../src/lib/v2/advisor/a0-quality";
import {
  describeSales,
  rfmSegment,
  assertPeriod,
  inPeriod,
} from "../../src/lib/v2/advisor/a1-descriptive";
import {
  computeMargin,
  simulateScenarios,
} from "../../src/lib/v2/advisor/a2-margin";

describe("A0 — metric dictionary and data quality", () => {
  it("defines every metric with a source", () => {
    for (const m of METRIC_DICTIONARY) {
      assert.ok(m.source.length > 0, m.id);
      assert.ok(m.label.length > 0, m.id);
    }
  });

  it("rejects an unknown metric", () => {
    assert.throws(() => metricDefinition("nope"), MoneyError);
  });

  it("marks unknown cost and missing currency as gaps", () => {
    const r = assessDataQuality({
      rows: [
        { ref: "o1", costMinor: null, currency: "SAR", legacySource: false, tagged: true, reconciled: true },
        { ref: "o2", costMinor: "100", currency: null, legacySource: false, tagged: true, reconciled: true },
      ],
    });
    assert.equal(r.acceptable, false);
    assert.equal(r.counts.unknownCost, 1);
    assert.equal(r.counts.missingCurrency, 1);
  });

  it("flags untagged legacy rows", () => {
    const r = assessDataQuality({
      rows: [{ ref: "o1", costMinor: "100", currency: "SAR", legacySource: true, tagged: false, reconciled: true }],
    });
    assert.equal(r.counts.legacyUntagged, 1);
  });

  it("is acceptable when fully reconciled and tagged", () => {
    const r = assessDataQuality({
      rows: [{ ref: "o1", costMinor: "100", currency: "SAR", legacySource: true, tagged: true, reconciled: true }],
    });
    assert.equal(r.acceptable, true);
    assert.equal(assertReadyForAnalysis(r), true);
  });

  it("refuses analysis when there are gaps", () => {
    const r = assessDataQuality({
      rows: [{ ref: "o1", costMinor: null, currency: "SAR", legacySource: false, tagged: true, reconciled: true }],
    });
    assert.throws(() => assertReadyForAnalysis(r), MoneyError);
  });
});

describe("A1 — descriptive analysis separates currencies", () => {
  const rows = [
    { currency: "SAR", amountMinor: "1000", at: "2026-06-01", customerId: "c1", productId: "p1" },
    { currency: "SAR", amountMinor: "2000", at: "2026-06-02", customerId: "c1", productId: "p2" },
    { currency: "USD", amountMinor: "500", at: "2026-06-03", customerId: "c2", productId: "p1" },
  ];
  const period = { from: "2026-06-01", to: "2026-06-30" };

  it("groups by currency without mixing", () => {
    const r = describeSales(rows, period);
    assert.equal(r.byCurrency.SAR.totalMinor, "3000");
    assert.equal(r.byCurrency.USD.totalMinor, "500");
    assert.equal(r.note, "descriptive-only");
  });

  it("ranks customers per currency", () => {
    const r = describeSales(rows, period);
    assert.equal(r.topCustomers[0].customerId, "c1");
    assert.equal(r.topCustomers[0].currency, "SAR");
    assert.equal(r.topCustomers[0].totalMinor, "3000");
  });

  it("excludes rows outside the period", () => {
    const r = describeSales(rows, { from: "2026-06-02", to: "2026-06-02" });
    assert.equal(r.byCurrency.SAR.totalMinor, "2000");
  });

  it("validates periods", () => {
    assert.throws(() => assertPeriod({ from: "2026-06-30", to: "2026-06-01" }), MoneyError);
    assert.throws(() => assertPeriod({ from: "bad", to: "2026-06-01" }), MoneyError);
  });

  it("inPeriod is inclusive of the whole end day", () => {
    assert.equal(inPeriod("2026-06-30T23:59:00Z", period), true);
  });

  it("RFM classification is rule-based", () => {
    const t = { recencyDays: 30, frequency: 3, monetaryMinor: "10000" };
    assert.equal(rfmSegment({ customerId: "c", currency: "SAR", recencyDays: 5, frequency: 5, monetaryMinor: "20000" }, t), "champions");
    assert.equal(rfmSegment({ customerId: "c", currency: "SAR", recencyDays: 90, frequency: 1, monetaryMinor: "100" }, t), "lost");
    assert.throws(() => rfmSegment({ customerId: "c", currency: "SAR", recencyDays: -1, frequency: 1, monetaryMinor: "100" }, t), MoneyError);
  });
});

describe("A2 — margin with unknown cost is never faked", () => {
  it("returns unknown-cost when cost is null", () => {
    const r = computeMargin({
      currency: "SAR",
      netRevenue: money("SAR", BigInt(10000)),
      cost: null,
    });
    assert.equal(r.status, "unknown-cost");
  });

  it("computes margin and safe discount", () => {
    const r = computeMargin({
      currency: "SAR",
      netRevenue: money("SAR", BigInt(10000)),
      cost: money("SAR", BigInt(6000)),
    });
    assert.equal(r.status, "known");
    if (r.status === "known") {
      assert.equal(r.marginMinor, "4000");
      assert.equal(r.marginBasisPoints, 4000);
      assert.equal(r.maxSafeDiscountBasisPoints, 4000);
    }
  });

  it("refuses to simulate with an unknown cost", () => {
    assert.throws(
      () =>
        simulateScenarios({
          currency: "SAR",
          netRevenue: money("SAR", BigInt(10000)),
          cost: null,
          scenarios: [{ label: "x", extraDiscountBasisPoints: 1000 }],
        }),
      MoneyError,
    );
  });

  it("simulates discount scenarios without applying them", () => {
    const r = simulateScenarios({
      currency: "SAR",
      netRevenue: money("SAR", BigInt(10000)),
      cost: money("SAR", BigInt(6000)),
      scenarios: [{ label: "10%", extraDiscountBasisPoints: 1000 }],
    });
    assert.equal(r[0].resultingRevenue.minor, "9000");
    assert.equal(r[0].resultingMarginMinor, "3000");
    assert.equal(r[0].profitable, true);
  });

  it("flags a scenario that loses money", () => {
    const r = simulateScenarios({
      currency: "SAR",
      netRevenue: money("SAR", BigInt(10000)),
      cost: money("SAR", BigInt(9500)),
      scenarios: [{ label: "20%", extraDiscountBasisPoints: 2000 }],
    });
    assert.equal(r[0].profitable, false);
  });
});
