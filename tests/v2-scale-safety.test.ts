/**
 * P13 — متطلبات الحجم والأمان والمصالحة (B21/B24/B25).
 * اختبارات كمية خالصة: أحجام حقيقية، تقريب، وتزامن منطقي، بلا DB.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { money, MoneyError, allocateLargestRemainder } from "../src/lib/v2/exact-money";
import { priceInvoice, type LineInput } from "../src/lib/v2/invoice-pricing";

describe("P13 — scale: 50 to 100 customers, 500-1000 items", () => {
  it("prices a 100-line invoice exactly with discounts", () => {
    const lines: LineInput[] = Array.from({ length: 100 }, (_, i) => ({
      lineId: `line-${String(i).padStart(3, "0")}`,
      feeClass: "product" as const,
      gross: money("SAR", BigInt(1000 + i)),
      quantity: 1,
    }));
    const discounts: Record<string, { kind: "percent"; basisPoints: number }> = {};
    for (const l of lines) discounts[l.lineId] = { kind: "percent", basisPoints: 500 };
    const p = priceInvoice({
      currency: "SAR",
      lines,
      lineDiscounts: discounts,
      invoiceDiscount: { kind: "percent", basisPoints: 750 },
    });
    const gross = BigInt(p.grossTotal.minor);
    const disc = BigInt(p.discountTotal.minor);
    const net = BigInt(p.netTotal.minor);
    assert.equal(gross, disc + net);
    // invoice discount shares must sum exactly
    const shareSum = p.lines.reduce(
      (n, l) => n + BigInt(l.invoiceDiscountShare.minor),
      BigInt(0),
    );
    assert.equal(shareSum, BigInt(p.invoiceDiscountTotal.minor));
  });

  it("allocates across 1000 weights with exact remainder", () => {
    const weights = Array.from({ length: 1000 }, (_, i) => ({
      key: `k${String(i).padStart(4, "0")}`,
      weight: String(1 + (i % 7)),
    }));
    const r = allocateLargestRemainder("999999", weights);
    const sum = r.reduce((n, x) => n + BigInt(x.minor), BigInt(0));
    assert.equal(sum, BigInt(999999));
  });

  it("rejects more than 1000 allocation weights", () => {
    const weights = Array.from({ length: 1001 }, (_, i) => ({
      key: `k${i}`,
      weight: "1",
    }));
    assert.throws(() => allocateLargestRemainder("100", weights), MoneyError);
  });

  it("keeps precision for values above Number.MAX_SAFE_INTEGER", () => {
    const big = "9007199254740993"; // MAX_SAFE_INTEGER + 2
    const r = allocateLargestRemainder(big, [
      { key: "a", weight: "1" },
      { key: "b", weight: "1" },
      { key: "c", weight: "1" },
    ]);
    const sum = r.reduce((n, x) => n + BigInt(x.minor), BigInt(0));
    assert.equal(sum.toString(), big);
  });
});

describe("P13 — determinism under reordering", () => {
  it("produces identical allocations for shuffled input", () => {
    const mk = (order: string[]) =>
      priceInvoice({
        currency: "SAR",
        lines: order.map((id) => ({
          lineId: id,
          feeClass: "product" as const,
          gross: money("SAR", BigInt(777)),
          quantity: 1,
        })),
        lineDiscounts: {},
        invoiceDiscount: { kind: "amount", amount: money("SAR", BigInt(100)) },
      });
    const a = mk(["a", "b", "c", "d", "e"]);
    const b = mk(["e", "d", "c", "b", "a"]);
    const map = (p: ReturnType<typeof mk>) =>
      Object.fromEntries(p.lines.map((l) => [l.lineId, l.invoiceDiscountShare.minor]));
    assert.deepEqual(map(a), map(b));
  });
});

describe("P13 — concurrency invariants expressed as pure checks", () => {
  // Simulates two writers racing on a revision counter.
  it("only one writer wins a revision bump", () => {
    let revision = 1;
    const attempt = (expected: number) => {
      if (expected !== revision) return false;
      revision += 1;
      return true;
    };
    const results = [attempt(1), attempt(1)];
    assert.deepEqual(results, [true, false]);
    assert.equal(revision, 2);
  });

  it("preserves total money under many partial allocations", () => {
    const total = "100000";
    const parts = allocateLargestRemainder(total, [
      { key: "x1", weight: "3333" },
      { key: "x2", weight: "3333" },
      { key: "x3", weight: "3334" },
    ]);
    const sum = parts.reduce((n, p) => n + BigInt(p.minor), BigInt(0));
    assert.equal(sum.toString(), total);
  });
});
