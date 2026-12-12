import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError, money } from "../src/lib/v2/exact-money";
import {
  convertApproved,
  assertApprovedFx,
  computeRefund,
  validateZeroValueAuthorization,
  type ApprovedFx,
} from "../src/lib/v2/fx-refund";

const AT = "2026-12-12T10:00:00.000Z";
const fx: ApprovedFx = {
  from: "USD",
  to: "SAR",
  fromExponent: 2,
  toExponent: 2,
  numerator: "375",
  denominator: "100",
  rounding: "half-up",
  source: "manual-approved",
  observedAt: AT,
  approvedBy: "owner",
  approvalRef: "APR-1",
};

describe("FIN-FX — manual approved, frozen rate only", () => {
  it("converts with an approved frozen snapshot", () => {
    const r = convertApproved(money("USD", BigInt(10000)), fx);
    // 100.00 USD * 3.75 = 375.00 SAR
    assert.equal(r.money.currency, "SAR");
    assert.equal(r.money.minor, "37500");
    assert.equal(r.snapshot.observedAt, AT);
  });

  it("rejects an unapproved snapshot (no approver)", () => {
    assert.throws(
      () => assertApprovedFx({ ...fx, approvedBy: "" }),
      MoneyError,
    );
  });

  it("rejects an automatic/live provider source", () => {
    assert.throws(
      () => assertApprovedFx({ ...fx, source: "auto-fetch" }),
      MoneyError,
    );
  });

  it("rejects conversion when value currency mismatches fx.from", () => {
    assert.throws(
      () => convertApproved(money("SAR", BigInt(100)), fx),
      MoneyError,
    );
  });

  it("rejects unsupported currency", () => {
    assert.throws(
      () => assertApprovedFx({ ...fx, from: "EUR" }),
      MoneyError,
    );
  });

  it("rejects an invalid instant", () => {
    assert.throws(
      () => assertApprovedFx({ ...fx, observedAt: "not-a-date" }),
      MoneyError,
    );
  });
});

describe("FIN-ZERO-FEES / refunds — invoice currency by default", () => {
  const base = {
    invoiceCurrency: "SAR",
    productNet: money("SAR", BigInt(10000)),
    fees: money("SAR", BigInt(2000)),
    totalQuantity: 10,
    refundFees: false,
  };

  it("partial product refund is proportional to quantity", () => {
    const r = computeRefund({ ...base, refundedQuantity: 3 });
    assert.equal(r.productRefund.minor, "3000");
    assert.equal(r.feeRefund.minor, "0");
    assert.equal(r.totalRefund.minor, "3000");
    assert.equal(r.currency, "SAR");
  });

  it("full refund returns product net exactly", () => {
    const r = computeRefund({ ...base, refundedQuantity: 10 });
    assert.equal(r.productRefund.minor, "10000");
  });

  it("fee refund is separate and only when explicitly requested", () => {
    const r = computeRefund({ ...base, refundedQuantity: 10, refundFees: true });
    assert.equal(r.productRefund.minor, "10000");
    assert.equal(r.feeRefund.minor, "2000");
    assert.equal(r.totalRefund.minor, "12000");
  });

  it("HALF_UP proportional refund rounds deterministically", () => {
    // 3 of 7 from 1000 -> 428.57 -> HALF_UP 429
    const r = computeRefund({
      invoiceCurrency: "SAR",
      productNet: money("SAR", BigInt(1000)),
      fees: money("SAR", BigInt(0)),
      totalQuantity: 7,
      refundedQuantity: 3,
      refundFees: false,
    });
    assert.equal(r.productRefund.minor, "429");
  });

  it("rejects refund quantity above total", () => {
    assert.throws(
      () => computeRefund({ ...base, refundedQuantity: 11 }),
      MoneyError,
    );
  });

  it("rejects mixed currencies", () => {
    assert.throws(
      () =>
        computeRefund({
          ...base,
          refundedQuantity: 1,
          fees: money("USD", BigInt(100)),
        }),
      MoneyError,
    );
  });
});

describe("FIN-FX — alternative refund currency requires documented approval", () => {
  it("refuses alt currency without approval", () => {
    assert.throws(
      () =>
        computeRefund({
          invoiceCurrency: "USD",
          productNet: money("USD", BigInt(10000)),
          fees: money("USD", BigInt(0)),
          totalQuantity: 10,
          refundedQuantity: 10,
          refundFees: false,
          requestedCurrency: "SAR",
        }),
      MoneyError,
    );
  });

  it("refuses alt currency with wrong permission scope", () => {
    assert.throws(
      () =>
        computeRefund({
          invoiceCurrency: "USD",
          productNet: money("USD", BigInt(10000)),
          fees: money("USD", BigInt(0)),
          totalQuantity: 10,
          refundedQuantity: 10,
          refundFees: false,
          requestedCurrency: "SAR",
          altCurrencyApproval: {
            permission: "refund.issue",
            by: "owner",
            at: AT,
          },
          fx,
        }),
      MoneyError,
    );
  });

  it("converts with approval and a frozen snapshot", () => {
    const r = computeRefund({
      invoiceCurrency: "USD",
      productNet: money("USD", BigInt(10000)),
      fees: money("USD", BigInt(0)),
      totalQuantity: 10,
      refundedQuantity: 10,
      refundFees: false,
      requestedCurrency: "SAR",
      altCurrencyApproval: {
        permission: "refund.alt-currency.approve",
        by: "owner",
        at: AT,
      },
      fx,
    });
    assert.equal(r.currency, "SAR");
    assert.equal(r.productRefund.minor, "37500");
    assert.equal(r.fxSnapshot?.observedAt, AT);
  });
});

describe("FIN-ZERO-FEES — zero value requires reason and permission", () => {
  it("accepts a zero invoice with a documented reason", () => {
    assert.equal(
      validateZeroValueAuthorization({
        reason: "هدية ترويجية معتمدة من المالك",
        permission: "invoice.zero.authorize",
      }),
      true,
    );
  });

  it("rejects a zero invoice with no reason", () => {
    assert.throws(
      () =>
        validateZeroValueAuthorization({
          reason: "",
          permission: "invoice.zero.authorize",
        }),
      MoneyError,
    );
  });

  it("rejects a zero invoice without permission", () => {
    assert.throws(
      () =>
        validateZeroValueAuthorization({
          reason: "سبب موثق كافٍ هنا",
          permission: "invoice.approve",
        }),
      MoneyError,
    );
  });
});
