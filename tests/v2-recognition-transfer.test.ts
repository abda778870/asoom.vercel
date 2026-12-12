import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError, money } from "../src/lib/v2/exact-money";
import {
  computeRecognition,
  computeProfit,
  reconcileLedger,
} from "../src/lib/v2/recognition";
import {
  TransferLedger,
  computeExcess,
  uniquenessKey,
  assertPaymentAllowed,
  type Actor,
} from "../src/lib/v2/transfer-ledger";

const owner: Actor = {
  userId: "owner",
  permissions: ["transfer.approve", "transfer.review", "transfer.reverse"],
};
const viewer: Actor = { userId: "viewer", permissions: ["transfer.review"] };
const AT = "2026-12-12T10:00:00.000Z";

describe("FIN-RECOGNITION — revenue only on actual delivery", () => {
  it("recognizes nothing before delivery", () => {
    const r = computeRecognition({
      approvedNetTotal: money("SAR", BigInt(10000)),
      deliveredQuantity: 0,
      orderedQuantity: 10,
      advancesReceived: money("SAR", BigInt(5000)),
    });
    assert.equal(r.recognizedRevenue.minor, "0");
    assert.equal(r.advanceLiability.minor, "5000");
    assert.equal(r.fullyDelivered, false);
  });

  it("recognizes full revenue on full delivery", () => {
    const r = computeRecognition({
      approvedNetTotal: money("SAR", BigInt(10000)),
      deliveredQuantity: 10,
      orderedQuantity: 10,
      advancesReceived: money("SAR", BigInt(10000)),
    });
    assert.equal(r.recognizedRevenue.minor, "10000");
    assert.equal(r.advanceLiability.minor, "0");
    assert.equal(r.fullyDelivered, true);
  });

  it("recognizes proportionally on partial delivery", () => {
    const r = computeRecognition({
      approvedNetTotal: money("SAR", BigInt(10000)),
      deliveredQuantity: 4,
      orderedQuantity: 10,
      advancesReceived: money("SAR", BigInt(10000)),
    });
    assert.equal(r.recognizedRevenue.minor, "4000");
    assert.equal(r.advanceLiability.minor, "6000");
  });

  it("rejects delivery exceeding order", () => {
    assert.throws(
      () =>
        computeRecognition({
          approvedNetTotal: money("SAR", BigInt(100)),
          deliveredQuantity: 11,
          orderedQuantity: 10,
          advancesReceived: money("SAR", BigInt(0)),
        }),
      MoneyError,
    );
  });

  it("rejects advance in a different currency", () => {
    assert.throws(
      () =>
        computeRecognition({
          approvedNetTotal: money("SAR", BigInt(100)),
          deliveredQuantity: 1,
          orderedQuantity: 1,
          advancesReceived: money("USD", BigInt(100)),
        }),
      MoneyError,
    );
  });
});

describe("FIN-RECOGNITION — unknown cost is NULL, never zero profit", () => {
  it("returns unknown-cost status instead of a fake profit", () => {
    const p = computeProfit({
      recognizedRevenue: money("SAR", BigInt(10000)),
      cost: null,
    });
    assert.equal(p.status, "unknown-cost");
  });

  it("computes profit when cost is known", () => {
    const p = computeProfit({
      recognizedRevenue: money("SAR", BigInt(10000)),
      cost: money("SAR", BigInt(6000)),
    });
    assert.equal(p.status, "known");
    if (p.status === "known") assert.equal(p.profit.minor, "4000");
  });

  it("advances are liabilities and never counted as revenue", () => {
    const r = reconcileLedger([
      { kind: "advance", amount: money("SAR", BigInt(5000)), ref: "a" },
      { kind: "revenue", amount: money("SAR", BigInt(0)), ref: "b" },
    ]);
    assert.equal(r.advances?.minor, "5000");
    assert.equal(r.revenue?.minor, "0");
    assert.equal(r.balanced, true);
  });
});

describe("FIN-TRANSFER — proof is not payment", () => {
  it("submitted proof is not counted as paid", () => {
    const l = new TransferLedger();
    l.submit({
      id: "t1",
      providerId: "p1",
      accountId: "acc1",
      reference: "REF-1",
      amount: money("SAR", BigInt(5000)),
      actor: owner,
      at: AT,
    });
    assert.equal(l.isPaid("t1"), false);
    assert.equal(l.get("t1")?.state, "submitted");
  });

  it("approved transfer becomes a payment", () => {
    const l = new TransferLedger();
    l.submit({
      id: "t1",
      providerId: "p1",
      accountId: "acc1",
      reference: "REF-1",
      amount: money("SAR", BigInt(5000)),
      actor: owner,
      at: AT,
    });
    l.approve({ id: "t1", actor: owner, at: AT });
    assert.equal(l.isPaid("t1"), true);
    assert.equal(l.get("t1")?.state, "approved");
  });

  it("blocks duplicate reference within provider+account", () => {
    const l = new TransferLedger();
    l.submit({
      id: "t1",
      providerId: "p1",
      accountId: "acc1",
      reference: "REF-1",
      amount: money("SAR", BigInt(5000)),
      actor: owner,
      at: AT,
    });
    assert.throws(
      () =>
        l.submit({
          id: "t2",
          providerId: "p1",
          accountId: "acc1",
          reference: "REF-1",
          amount: money("SAR", BigInt(7000)),
          actor: owner,
          at: AT,
        }),
      MoneyError,
    );
  });

  it("allows same reference under a different account", () => {
    const l = new TransferLedger();
    l.submit({
      id: "t1",
      providerId: "p1",
      accountId: "acc1",
      reference: "REF-1",
      amount: money("SAR", BigInt(5000)),
      actor: owner,
      at: AT,
    });
    assert.doesNotThrow(() =>
      l.submit({
        id: "t2",
        providerId: "p1",
        accountId: "acc2",
        reference: "REF-1",
        amount: money("SAR", BigInt(5000)),
        actor: owner,
        at: AT,
      }),
    );
  });

  it("rejects approval by a user lacking the permission", () => {
    const l = new TransferLedger();
    l.submit({
      id: "t1",
      providerId: "p1",
      accountId: "acc1",
      reference: "REF-1",
      amount: money("SAR", BigInt(5000)),
      actor: owner,
      at: AT,
    });
    assert.throws(() => l.approve({ id: "t1", actor: viewer, at: AT }), MoneyError);
  });

  it("records every financial action in the audit log", () => {
    const l = new TransferLedger();
    l.submit({
      id: "t1",
      providerId: "p1",
      accountId: "acc1",
      reference: "REF-1",
      amount: money("SAR", BigInt(5000)),
      actor: owner,
      at: AT,
    });
    l.approve({ id: "t1", actor: owner, at: AT });
    l.reverse({ id: "t1", actor: owner, at: AT, reason: "test" });
    const audit = l.auditEntries();
    assert.equal(audit.length, 3);
    assert.deepEqual(
      audit.map((a) => a.action),
      ["transfer.approve", "transfer.approve", "transfer.reverse"],
    );
    assert.deepEqual(
      audit.map((a) => a.seq),
      [1, 2, 3],
    );
  });

  it("rejects non-positive transfer amounts", () => {
    const l = new TransferLedger();
    assert.throws(
      () =>
        l.submit({
          id: "t1",
          providerId: "p1",
          accountId: "acc1",
          reference: "REF-1",
          amount: money("SAR", BigInt(0)),
          actor: owner,
          at: AT,
        }),
      MoneyError,
    );
  });
});

describe("FIN-TRANSFER — excess is a customer liability", () => {
  it("computes excess when paid above invoice", () => {
    const r = computeExcess({
      approvedPaid: money("SAR", BigInt(12000)),
      invoiceNet: money("SAR", BigInt(10000)),
    });
    assert.equal(r.excess.minor, "2000");
    assert.equal(r.isLiability, true);
  });

  it("returns zero excess when underpaid", () => {
    const r = computeExcess({
      approvedPaid: money("SAR", BigInt(8000)),
      invoiceNet: money("SAR", BigInt(10000)),
    });
    assert.equal(r.excess.minor, "0");
  });

  it("forbids zero-value payments", () => {
    assert.throws(
      () =>
        assertPaymentAllowed({
          invoiceNet: money("SAR", BigInt(0)),
          paymentAmount: money("SAR", BigInt(0)),
        }),
      MoneyError,
    );
  });

  it("uniqueness key is scoped by provider+account+reference", () => {
    assert.equal(
      uniquenessKey("p1", "acc1", "REF"),
      uniquenessKey("p1", "acc1", "REF"),
    );
    assert.notEqual(
      uniquenessKey("p1", "acc1", "REF"),
      uniquenessKey("p2", "acc1", "REF"),
    );
  });
});
