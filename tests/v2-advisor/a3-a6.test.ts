import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError } from "../../src/lib/v2/exact-money";
import { propose, SuggestionLedger, type Evidence } from "../../src/lib/v2/advisor/a3-opportunities";
import {
  assertTarget,
  targetProgress,
  analyzeLiquidityVsProfit,
  explainLoss,
  type Target,
} from "../../src/lib/v2/advisor/a4-targets";
import {
  assertCampaignReady,
  eligibleAudience,
  AttributionLedger,
  classifyDelivery,
  type Campaign,
} from "../../src/lib/v2/advisor/a5-campaigns";
import {
  assertReporter,
  assertSchedule,
  buildReport,
  summarizeAttempts,
  type Reporter,
} from "../../src/lib/v2/advisor/a6-reports";

const AT = "2026-12-12T10:00:00.000Z";
const evidence = (n = 2): Evidence[] =>
  Array.from({ length: n }, (_, i) => ({
    ref: `r${i}`,
    kind: "sales" as const,
    detail: `دليل ${i}`,
  }));

describe("A3 — suggestions are explained, unique and never auto-applied", () => {
  it("abstains when evidence is insufficient", () => {
    const r = propose({
      key: "k1",
      kind: "discount-safe",
      version: "a3-1",
      confidenceBasisPoints: 5000,
      evidence: evidence(1),
      validUntil: "2026-12-31T00:00:00.000Z",
    });
    assert.ok("abstained" in r);
  });

  it("builds a suggestion with evidence and version", () => {
    const r = propose({
      key: "k1",
      kind: "discount-safe",
      version: "a3-1",
      confidenceBasisPoints: 5000,
      evidence: evidence(2),
      validUntil: "2026-12-31T00:00:00.000Z",
    });
    assert.ok(!("abstained" in r));
    if (!("abstained" in r)) {
      assert.equal(r.autoApplied, false);
      assert.equal(r.evidence.length, 2);
    }
  });

  it("rejects an invalid version", () => {
    assert.throws(
      () =>
        propose({
          key: "k",
          kind: "discount-safe",
          version: "",
          confidenceBasisPoints: 100,
          evidence: evidence(2),
          validUntil: AT,
        }),
      MoneyError,
    );
  });

  it("ledger deduplicates and requires a decision note", () => {
    const l = new SuggestionLedger();
    const s = propose({
      key: "k1",
      kind: "review-margin",
      version: "a3-1",
      confidenceBasisPoints: 4000,
      evidence: evidence(2),
      validUntil: "2026-12-31T00:00:00.000Z",
    });
    if ("abstained" in s) throw new Error("unexpected abstain");
    assert.equal(l.add(s).added, true);
    assert.equal(l.add(s).added, false);
    assert.throws(
      () =>
        l.decide({ suggestionKey: "k1", action: "accepted", by: "o", at: AT, note: "لا" }),
      MoneyError,
    );
    l.decide({
      suggestionKey: "k1",
      action: "accepted",
      by: "o",
      at: AT,
      note: "قرار موثق بالقبول",
    });
    assert.deepEqual(l.accepted(), ["k1"]);
  });

  it("detects an expired suggestion", () => {
    const l = new SuggestionLedger();
    const s = propose({
      key: "k1",
      kind: "review-margin",
      version: "v",
      confidenceBasisPoints: 4000,
      evidence: evidence(2),
      validUntil: "2026-12-01T00:00:00.000Z",
    });
    if ("abstained" in s) throw new Error("unexpected");
    l.add(s);
    assert.equal(l.isExpired("k1", AT), true);
  });
});

describe("A4 — targets and variance", () => {
  const t: Target = {
    id: "t1",
    kind: "sales",
    currency: "SAR",
    period: { from: "2026-01-01", to: "2026-12-31" },
    targetMinor: "100000",
    source: "v2 revenue",
  };

  it("validates a target", () => {
    assert.equal(assertTarget(t), true);
  });

  it("computes achievement and variance", () => {
    const r = targetProgress({ target: t, actualMinor: "80000" });
    assert.equal(r.varianceMinor, "-20000");
    assert.equal(r.attainmentBasisPoints, 8000);
    assert.equal(r.onTrack, false);
  });

  it("marks a met target on track", () => {
    const r = targetProgress({ target: t, actualMinor: "100000" });
    assert.equal(r.onTrack, true);
    assert.equal(r.attainmentBasisPoints, 10000);
  });

  it("rejects a zero target", () => {
    assert.throws(
      () => targetProgress({ target: { ...t, targetMinor: "0" }, actualMinor: "1" }),
      MoneyError,
    );
  });

  it("warns that low cash is not accounting loss", () => {
    const r = analyzeLiquidityVsProfit({
      cashMinor: "-1000",
      profitMinor: "5000",
      currency: "SAR",
      asOf: AT,
    });
    assert.equal(r.cashIsNotProfit, true);
    assert.ok(r.warning);
  });

  it("warns when profit is negative despite cash", () => {
    const r = analyzeLiquidityVsProfit({
      cashMinor: "9000",
      profitMinor: "-2000",
      currency: "SAR",
      asOf: AT,
    });
    assert.ok(r.warning);
  });

  it("explains loss from supported drivers only", () => {
    const r = explainLoss({
      currency: "SAR",
      totalLossMinor: "5000",
      drivers: [
        { kind: "discount", amountMinor: "3000", evidenceRefs: ["d1"] },
        { kind: "returns", amountMinor: "1000", evidenceRefs: ["r1"] },
      ],
    });
    assert.equal(r.explainedMinor, "4000");
    assert.equal(r.unexplainedMinor, "1000");
    assert.equal(r.fullyExplained, false);
  });

  it("refuses an unsupported driver", () => {
    assert.throws(
      () =>
        explainLoss({
          currency: "SAR",
          totalLossMinor: "1000",
          drivers: [{ kind: "fx", amountMinor: "1000", evidenceRefs: [] }],
        }),
      MoneyError,
    );
  });
});

describe("A5 — campaigns respect opt-out and never double-count", () => {
  const c: Campaign = {
    id: "c1",
    name: "حملة",
    approvedBy: "owner",
    approvedAt: AT,
    templateId: "tpl-1",
    audience: ["a", "b", "c"],
  };

  it("validates a ready campaign", () => {
    assert.equal(assertCampaignReady(c), true);
  });

  it("refuses an unapproved campaign", () => {
    assert.throws(() => assertCampaignReady({ ...c, approvedBy: "" }), MoneyError);
  });

  it("removes opted-out customers", () => {
    assert.deepEqual(eligibleAudience({ campaign: c, optedOut: ["b"] }), ["a", "c"]);
  });

  it("rejects duplicate audience members", () => {
    assert.throws(
      () => assertCampaignReady({ ...c, audience: ["a", "a"] }),
      MoneyError,
    );
  });

  it("attributes a conversion only once", () => {
    const l = new AttributionLedger();
    assert.equal(l.attribute({ conversionId: "v1", campaignId: "c1", valueMinor: "1000", currency: "SAR" }).recorded, true);
    const second = l.attribute({ conversionId: "v1", campaignId: "c2" });
    assert.equal(second.recorded, false);
    assert.equal(second.existing?.campaignId, "c1");
  });

  it("totals per campaign per currency", () => {
    const l = new AttributionLedger();
    l.attribute({ conversionId: "v1", campaignId: "c1", valueMinor: "1000", currency: "SAR" });
    l.attribute({ conversionId: "v2", campaignId: "c1", valueMinor: "500", currency: "SAR" });
    const t = l.totalsByCampaign();
    assert.equal(t.c1.count, 2);
    assert.equal(t.c1.byCurrency.SAR, "1500");
  });

  it("classifies delivery only from provider receipts", () => {
    const r = classifyDelivery([
      { providerMessageId: "m1", state: "delivered" },
      { providerMessageId: "m2", state: "failed" },
      { providerMessageId: "", state: "queued" },
    ]);
    assert.equal(r.delivered, 1);
    assert.equal(r.failed, 1);
    assert.equal(r.unknown, 1);
    assert.equal(r.claimedDeliveredWithoutProof, 0);
  });
});

describe("A6 — reports from facts with authorized destinations", () => {
  const reporter: Reporter = {
    id: "r1",
    channel: "telegram",
    destination: "-100123",
    authorized: true,
  };

  it("accepts an authorized reporter", () => {
    assert.equal(assertReporter(reporter), true);
  });

  it("refuses an unauthorized destination", () => {
    assert.throws(() => assertReporter({ ...reporter, authorized: false }), MoneyError);
  });

  it("validates a schedule", () => {
    assert.equal(assertSchedule({ cron: "0 9 * * *", timezone: "Asia/Aden" }), true);
    assert.throws(() => assertSchedule({ cron: "bad", timezone: "Asia/Aden" }), MoneyError);
  });

  it("builds a report from sourced facts", () => {
    const r = buildReport({
      title: "تقرير",
      generatedAt: AT,
      facts: [{ metricId: "sales.revenue", label: "الإيراد", valueMinor: "1000", currency: "SAR", source: "v2" }],
    });
    assert.equal(r.factCount, 1);
    assert.ok(r.lines[0].includes("1000"));
  });

  it("refuses a fact without a source", () => {
    assert.throws(
      () =>
        buildReport({
          title: "t",
          generatedAt: AT,
          facts: [{ metricId: "m", label: "l", valueMinor: "1", source: "" }],
        }),
      MoneyError,
    );
  });

  it("refuses a non-exact fact value", () => {
    assert.throws(
      () =>
        buildReport({
          title: "t",
          generatedAt: AT,
          facts: [{ metricId: "m", label: "l", valueMinor: "1.5", source: "v2" }],
        }),
      MoneyError,
    );
  });

  it("surfaces failures visibly", () => {
    const r = summarizeAttempts([
      { reporterId: "r1", at: AT, outcome: { ok: true, providerMessageId: "m1" } },
      { reporterId: "r2", at: AT, outcome: { ok: false, error: "rate limited" } },
    ]);
    assert.equal(r.sent, 1);
    assert.equal(r.failed, 1);
    assert.equal(r.visibleFailures[0].reporterId, "r2");
  });
});
