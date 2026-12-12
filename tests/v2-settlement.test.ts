import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError, money } from "../src/lib/v2/exact-money";
import {
  matchSupplierInvoice,
  allocateSharedCost,
  returnValueAtNetPrice,
  RefundRegistry,
  CurrencyWallet,
} from "../src/lib/v2/settlement";

const AT = "2026-12-12T10:00:00.000Z";

describe("B14 — supplier invoice matching exposes differences", () => {
  it("matches when lines equal the invoice total", () => {
    const r = matchSupplierInvoice({
      id: "s1",
      currency: "SAR",
      invoiceTotal: money("SAR", BigInt(10000)),
      lines: [
        { lineId: "a", amount: money("SAR", BigInt(6000)) },
        { lineId: "b", amount: money("SAR", BigInt(4000)) },
      ],
    });
    assert.equal(r.matched, true);
    assert.equal(r.difference.minor, "0");
  });

  it("reports a visible difference instead of hiding it", () => {
    const r = matchSupplierInvoice({
      id: "s1",
      currency: "SAR",
      invoiceTotal: money("SAR", BigInt(10500)),
      lines: [{ lineId: "a", amount: money("SAR", BigInt(10000)) }],
    });
    assert.equal(r.matched, false);
    assert.equal(r.difference.minor, "500");
  });

  it("allocates a coupon across lines and keeps the total exact", () => {
    const r = matchSupplierInvoice({
      id: "s1",
      currency: "SAR",
      invoiceTotal: money("SAR", BigInt(9000)),
      lines: [
        { lineId: "a", amount: money("SAR", BigInt(6000)) },
        { lineId: "b", amount: money("SAR", BigInt(4000)) },
      ],
      coupon: money("SAR", BigInt(1000)),
    });
    assert.equal(r.matched, true);
    const sum = (r.couponAllocation ?? []).reduce(
      (n, x) => n + BigInt(x.minor),
      BigInt(0),
    );
    assert.equal(sum, BigInt(1000));
  });

  it("rejects duplicate supplier line ids", () => {
    assert.throws(
      () =>
        matchSupplierInvoice({
          id: "s1",
          currency: "SAR",
          invoiceTotal: money("SAR", BigInt(100)),
          lines: [
            { lineId: "x", amount: money("SAR", BigInt(50)) },
            { lineId: "x", amount: money("SAR", BigInt(50)) },
          ],
        }),
      MoneyError,
    );
  });

  it("prevents double-allocating the same shared cost", () => {
    assert.throws(
      () =>
        allocateSharedCost({
          amount: money("SAR", BigInt(1000)),
          basis: [{ key: "a", weight: "5000" }],
          alreadyAllocatedKeys: ["a"],
        }),
      MoneyError,
    );
  });

  it("allocates a shared cost across distinct keys", () => {
    const r = allocateSharedCost({
      amount: money("SAR", BigInt(1000)),
      basis: [
        { key: "a", weight: "6000" },
        { key: "b", weight: "4000" },
      ],
      alreadyAllocatedKeys: [],
    });
    const sum = r.reduce((n, x) => n + BigInt(x.minor), BigInt(0));
    assert.equal(sum, BigInt(1000));
  });
});

describe("B15 — partial return at net customer price", () => {
  it("returns 18 per unit for price 20 with 10% discount", () => {
    const r = returnValueAtNetPrice({
      currency: "SAR",
      grossUnitPrice: money("SAR", BigInt(2000)),
      customerDiscountBasisPoints: 1000,
      returnedQuantity: 1,
      totalQuantity: 3,
    });
    assert.equal(r.netUnitPrice.minor, "1800");
    assert.equal(r.returnedAmount.minor, "1800");
  });

  it("returns 18 per unit for 20 units returned", () => {
    const r = returnValueAtNetPrice({
      currency: "SAR",
      grossUnitPrice: money("SAR", BigInt(2000)),
      customerDiscountBasisPoints: 1000,
      returnedQuantity: 20,
      totalQuantity: 20,
    });
    assert.equal(r.netUnitPrice.minor, "1800");
    assert.equal(r.returnedAmount.minor, "36000");
  });

  it("supports partial quantities", () => {
    const r = returnValueAtNetPrice({
      currency: "SAR",
      grossUnitPrice: money("SAR", BigInt(2000)),
      customerDiscountBasisPoints: 1000,
      returnedQuantity: 3,
      totalQuantity: 20,
    });
    assert.equal(r.returnedAmount.minor, "5400");
  });

  it("rejects returning more than sold", () => {
    assert.throws(
      () =>
        returnValueAtNetPrice({
          currency: "SAR",
          grossUnitPrice: money("SAR", BigInt(2000)),
          customerDiscountBasisPoints: 0,
          returnedQuantity: 21,
          totalQuantity: 20,
        }),
      MoneyError,
    );
  });
});

describe("B16 — no duplicate refunds", () => {
  it("registers an obligation once and returns it on retry", () => {
    const reg = new RefundRegistry();
    const a = reg.register({
      id: "o1",
      side: "customer",
      obligationKey: "ret-1",
      amount: money("SAR", BigInt(1800)),
    });
    const b = reg.register({
      id: "o2",
      side: "customer",
      obligationKey: "ret-1",
      amount: money("SAR", BigInt(1800)),
    });
    assert.equal(a.created, true);
    assert.equal(b.created, false);
    assert.equal(a.obligation.id, b.obligation.id);
    assert.equal(reg.all().length, 1);
  });

  it("keeps customer and supplier obligations separate", () => {
    const reg = new RefundRegistry();
    reg.register({
      id: "c1",
      side: "customer",
      obligationKey: "k",
      amount: money("SAR", BigInt(100)),
    });
    const s = reg.register({
      id: "s1",
      side: "supplier",
      obligationKey: "k",
      amount: money("SAR", BigInt(100)),
    });
    assert.equal(s.created, true);
    assert.equal(reg.all().length, 2);
  });

  it("settles once and refuses a second settlement", () => {
    const reg = new RefundRegistry();
    reg.register({
      id: "o1",
      side: "customer",
      obligationKey: "k",
      amount: money("SAR", BigInt(100)),
    });
    assert.equal(reg.settle("o1").state, "settled");
    assert.throws(() => reg.settle("o1"), MoneyError);
  });
});

describe("B17 — wallet ledger stays balanced", () => {
  it("deposits increase the balance and reconcile", () => {
    const w = new CurrencyWallet("SAR");
    w.deposit(money("SAR", BigInt(10000)), AT);
    w.deposit(money("SAR", BigInt(5000)), AT);
    assert.equal(w.balance().minor, "15000");
    const r = w.reconcile();
    assert.equal(r.balanced, true);
  });

  it("refuses withdrawal without approval", () => {
    const w = new CurrencyWallet("SAR");
    w.deposit(money("SAR", BigInt(10000)), AT);
    assert.throws(
      () =>
        w.withdraw({
          amount: money("SAR", BigInt(2000)),
          at: AT,
          approval: { by: "owner", permission: "wrong" },
        }),
      MoneyError,
    );
  });

  it("applies an approved withdrawal", () => {
    const w = new CurrencyWallet("SAR");
    w.deposit(money("SAR", BigInt(10000)), AT);
    w.withdraw({
      amount: money("SAR", BigInt(2000)),
      at: AT,
      approval: { by: "owner", permission: "wallet.withdraw.approve" },
    });
    assert.equal(w.balance().minor, "8000");
    assert.equal(w.reconcile().balanced, true);
  });

  it("refuses an overdraft", () => {
    const w = new CurrencyWallet("SAR");
    w.deposit(money("SAR", BigInt(1000)), AT);
    assert.throws(
      () =>
        w.withdraw({
          amount: money("SAR", BigInt(5000)),
          at: AT,
          approval: { by: "owner", permission: "wallet.withdraw.approve" },
        }),
      MoneyError,
    );
  });

  it("has no direct balance setter; only movements change it", () => {
    const w = new CurrencyWallet("SAR");
    w.deposit(money("SAR", BigInt(3000)), AT);
    w.refundIn(money("SAR", BigInt(500)), AT);
    assert.equal(w.balance().minor, "3500");
    assert.equal(w.ledger().length, 2);
  });

  it("rejects mixed-currency movements", () => {
    const w = new CurrencyWallet("SAR");
    assert.throws(() => w.deposit(money("USD", BigInt(100)), AT), MoneyError);
  });
});
