import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError, money } from "../src/lib/v2/exact-money";
import {
  priceInvoice,
  percentOf,
  applyLineDiscount,
  type LineInput,
} from "../src/lib/v2/invoice-pricing";
import {
  isDiscountEligible,
  currencyExponent,
  FINANCIAL_POLICY,
  FINANCIAL_POLICY_ID,
  ZERO_VALUE_ALLOWED,
  ZERO_TOTAL_PAYMENT_FORBIDDEN,
  UNKNOWN_COST_IS_NULL,
  TRANSFER_PROOF_IS_NOT_PAYMENT,
  TRANSFER_PAID_STATES,
  EXCESS_RECEIPT_IS_CUSTOMER_LIABILITY,
} from "../src/lib/v2/financial-policy";

const L = (
  lineId: string,
  minor: string,
  feeClass: "product" | "shipping" | "service" = "product",
  quantity = 1,
  code = "SAR",
): LineInput => ({
  lineId,
  feeClass,
  gross: money(code, BigInt(minor)),
  quantity,
});

describe("FINANCIAL-POLICY-002 constants are owner-approved and frozen", () => {
  it("exposes the approved policy id", () => {
    assert.equal(FINANCIAL_POLICY_ID, "ASOOM-V2-FINANCIAL-POLICY-002");
  });
  it("discounts products only, not shipping/service", () => {
    assert.equal(isDiscountEligible("product"), true);
    assert.equal(isDiscountEligible("shipping"), false);
    assert.equal(isDiscountEligible("service"), false);
  });
  it("uses explicit per-currency precision", () => {
    assert.equal(currencyExponent("YER"), 0);
    assert.equal(currencyExponent("SAR"), 2);
    assert.equal(currencyExponent("USD"), 2);
    assert.throws(() => currencyExponent("EUR"), MoneyError);
  });
  it("zero value allowed but fictitious payments forbidden", () => {
    assert.equal(ZERO_VALUE_ALLOWED, true);
    assert.equal(ZERO_TOTAL_PAYMENT_FORBIDDEN, true);
  });
  it("unknown cost is NULL, never zero", () => {
    assert.equal(UNKNOWN_COST_IS_NULL, true);
  });
  it("transfer proof is not payment; only approved counts as paid", () => {
    assert.equal(TRANSFER_PROOF_IS_NOT_PAYMENT, true);
    assert.deepEqual([...TRANSFER_PAID_STATES], ["approved"]);
  });
  it("excess receipt is a customer liability", () => {
    assert.equal(EXCESS_RECEIPT_IS_CUSTOMER_LIABILITY, true);
  });
  it("policy object is frozen", () => {
    assert.equal(Object.isFrozen(FINANCIAL_POLICY), true);
  });
});

describe("percentOf uses HALF_UP at currency precision", () => {
  it("computes 10% of 100.00 SAR = 10.00", () => {
    assert.deepEqual(percentOf(money("SAR", BigInt(10000)), 1000), {
      currency: "SAR",
      minor: "1000",
    });
  });
  it("rounds half up on exact .5 minor", () => {
    // 5% of 0.10 SAR = 0.005 -> HALF_UP -> 0.01
    assert.deepEqual(percentOf(money("SAR", BigInt(10)), 500), {
      currency: "SAR",
      minor: "1",
    });
  });
  it("YER has no minor units, so 10% of 1005 = 101 (100.5 -> 101)", () => {
    assert.deepEqual(percentOf(money("YER", BigInt(1005)), 1000), {
      currency: "YER",
      minor: "101",
    });
  });
  it("rejects invalid percent", () => {
    assert.throws(() => percentOf(money("SAR", BigInt(100)), -1), MoneyError);
    assert.throws(() => percentOf(money("SAR", BigInt(100)), 10001), MoneyError);
  });
});

describe("line discount application", () => {
  it("applies a fixed line amount", () => {
    const r = applyLineDiscount(L("a", "10000"), {
      kind: "amount",
      amount: money("SAR", BigInt(1500)),
    });
    assert.equal(r.discount.minor, "1500");
    assert.equal(r.net.minor, "8500");
  });
  it("rejects a line discount exceeding gross", () => {
    assert.throws(
      () =>
        applyLineDiscount(L("a", "1000"), {
          kind: "amount",
          amount: money("SAR", BigInt(2000)),
        }),
      MoneyError,
    );
  });
  it("rejects mismatched currency on line discount", () => {
    assert.throws(
      () =>
        applyLineDiscount(L("a", "1000"), {
          kind: "amount",
          amount: money("USD", BigInt(100)),
        }),
      MoneyError,
    );
  });
});

describe("priceInvoice — product discount first, then invoice discount", () => {
  it("excludes shipping and service from invoice discount", () => {
    const p = priceInvoice({
      currency: "SAR",
      lines: [
        L("p1", "10000", "product"),
        L("ship", "2000", "shipping"),
        L("svc", "1000", "service"),
      ],
      lineDiscounts: {},
      invoiceDiscount: { kind: "percent", basisPoints: 1000 }, // 10%
    });
    // eligible base = 10000 only
    assert.equal(p.eligibleBase.minor, "10000");
    assert.equal(p.invoiceDiscountTotal.minor, "1000");
    assert.equal(p.netTotal.minor, "12000"); // 10000-1000 +2000+1000
    const ship = p.lines.find((l) => l.lineId === "ship")!;
    assert.equal(ship.invoiceDiscountShare.minor, "0");
    assert.equal(ship.net.minor, "2000");
  });

  it("invoice discount base is net products AFTER line discounts", () => {
    const p = priceInvoice({
      currency: "SAR",
      lines: [L("p1", "10000")],
      lineDiscounts: { p1: { kind: "percent", basisPoints: 2000 } }, // 20% line
      invoiceDiscount: { kind: "percent", basisPoints: 1000 }, // 10% invoice
    });
    // line: 10000 -> 20% = 2000 -> net 8000; invoice 10% of 8000 = 800
    assert.equal(p.lineDiscountTotal.minor, "2000");
    assert.equal(p.eligibleBase.minor, "8000");
    assert.equal(p.invoiceDiscountTotal.minor, "800");
    assert.equal(p.netTotal.minor, "7200");
  });

  it("allocates invoice rounding remainders deterministically by lineId", () => {
    // three equal 3333 lines, 1% invoice discount = 99.99 -> 100 minor
    // shares must sum exactly to 100
    const p = priceInvoice({
      currency: "SAR",
      lines: [L("c", "3333"), L("a", "3333"), L("b", "3333")],
      lineDiscounts: {},
      invoiceDiscount: { kind: "amount", amount: money("SAR", BigInt(100)) },
    });
    const sum = p.lines.reduce((n, l) => n + BigInt(l.invoiceDiscountShare.minor), BigInt(0));
    assert.equal(sum, BigInt(100));
    assert.equal(p.netTotal.minor, "9899");
  });

  it("allocation is stable regardless of input order", () => {
    const mk = (order: string[]) =>
      priceInvoice({
        currency: "SAR",
        lines: order.map((id) => L(id, "3333")),
        lineDiscounts: {},
        invoiceDiscount: { kind: "amount", amount: money("SAR", BigInt(100)) },
      });
    const a = mk(["a", "b", "c"]);
    const b = mk(["c", "b", "a"]);
    const map = (p: ReturnType<typeof mk>) =>
      Object.fromEntries(p.lines.map((l) => [l.lineId, l.invoiceDiscountShare.minor]));
    assert.deepEqual(map(a), map(b));
  });

  it("enforces gross = discounts + net invariant", () => {
    const p = priceInvoice({
      currency: "YER",
      lines: [L("p1", "1005", "product", 1, "YER"), L("p2", "2995", "product", 1, "YER")],
      lineDiscounts: { p2: { kind: "percent", basisPoints: 333 } },
      invoiceDiscount: { kind: "percent", basisPoints: 750 },
    });
    const gross = BigInt(p.grossTotal.minor);
    const disc = BigInt(p.discountTotal.minor);
    const net = BigInt(p.netTotal.minor);
    assert.equal(gross, disc + net);
  });

  it("rejects duplicate line ids", () => {
    assert.throws(
      () =>
        priceInvoice({
          currency: "SAR",
          lines: [L("x", "100"), L("x", "200")],
          lineDiscounts: {},
          invoiceDiscount: { kind: "none" },
        }),
      MoneyError,
    );
  });

  it("rejects mixed currency lines", () => {
    assert.throws(
      () =>
        priceInvoice({
          currency: "SAR",
          lines: [
            L("a", "100"),
            { lineId: "b", feeClass: "product", gross: money("USD", BigInt(100)), quantity: 1 },
          ],
          lineDiscounts: {},
          invoiceDiscount: { kind: "none" },
        }),
      MoneyError,
    );
  });

  it("rejects invoice discount exceeding eligible base", () => {
    assert.throws(
      () =>
        priceInvoice({
          currency: "SAR",
          lines: [L("p", "1000")],
          lineDiscounts: {},
          invoiceDiscount: { kind: "amount", amount: money("SAR", BigInt(2000)) },
        }),
      MoneyError,
    );
  });

  it("supports a zero-total invoice (zero pricing allowed under policy)", () => {
    const p = priceInvoice({
      currency: "SAR",
      lines: [L("gift", "0")],
      lineDiscounts: {},
      invoiceDiscount: { kind: "none" },
    });
    assert.equal(p.netTotal.minor, "0");
    assert.equal(p.grossTotal.minor, "0");
  });
});
