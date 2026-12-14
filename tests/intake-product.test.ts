import test from "node:test";
import assert from "node:assert/strict";
import {
  parseProductText,
  productIdentity,
  safeProductAttributes,
  productDescription,
} from "../src/lib/intake/product";
test("OCR never treats SKU, quantity, discount or timestamp as a price", () => {
  const result = parseProductText(
    "SHEIN\nSKU: sz202610551\nSize: XL\nColor: Black\n20% OFF\n12:30\nQuantity 2",
    97,
  );
  assert.equal(result.referencePrice, "");
  assert.equal(result.extraction?.candidates.length, 0);
  assert.equal(result.sku, "sz202610551");
  assert.equal(result.size, "XL");
  assert.equal(result.color, "Black");
});
test("OCR preserves ambiguous multiple prices, low confidence and dollar currency for review", () => {
  for (const [text, confidence] of [
    ["SAR 99.50\nSAR 49.00", 98],
    ["SAR 49.00", 60],
    ["$39.01", 99],
  ] as const) {
    const r = parseProductText(text, confidence);
    assert.equal(r.extraction?.needsReview, true);
    assert.equal(
      r.referenceCurrency,
      text.includes("SAR") && confidence >= 75 ? "" : "",
    );
  }
  const result = parseProductText(
    "فستان\n٤٩٫٩٠ ر.س\nالمقاس: M\nاللون: أزرق",
    90,
  );
  assert.equal(result.referencePrice, "49.90");
  assert.equal(result.referenceCurrency, "SAR");
  assert.equal(result.size, "M");
});
test("OCR reference observations have provenance and never imply an approved invoice", () => {
  const r = parseProductText(
    "Summer floral dress\nSAR 49.90",
    92,
    "2026-11-28T12:00:00Z",
  );
  assert.equal(r.name, "Summer floral dress");
  assert.equal(r.referencePrice, "49.90");
  assert.equal(r.extraction?.source, "browser-ocr-unverified");
  assert.equal(r.extraction?.at, "2026-11-28T12:00:00Z");
  const safe = safeProductAttributes({
    ...r,
    extraction: {
      ...r.extraction,
      candidates: [{ amount: "0.01", currency: "SAR" }],
    },
  });
  assert.equal(
    safe.extraction?.candidates[0].amount,
    "49.90",
    "server derives candidates from evidence, not forged client fields",
  );
  assert.throws(() => safeProductAttributes({ referencePrice: "-1" }));
  assert.match(
    productDescription({ size: "M", color: "أسود", note: "فستان" }, "id"),
    /المقاس: M.*اللون: أسود/,
  );
});
test("SHEIN URL identity accepts legitimate product IDs, rejects misleading hosts and protocols", () => {
  assert.equal(
    productIdentity("https://ar.shein.com/Floral-Dress-p-12345678.html")
      ?.productId,
    "12345678",
  );
  assert.equal(
    productIdentity("https://shein.com.attacker.invalid/item-p-1234.html")
      ?.supplier,
    "other",
  );
  assert.equal(productIdentity("javascript:alert(1)"), null);
  assert.equal(productIdentity("https://user:password@shein.com"), null);
});
test("OCR separates old prices on other lines and preserves decimal commas", () => {
  const product = parseProductText("قبل SAR 90.00\nالآن SAR 49,90", 95);
  assert.equal(product.referencePrice, "49.90");
  assert.equal(parseProductText("١٬٢٣٤٫٥٠ ر.س", 91).referencePrice, "1234.50");
  assert.equal(parseProductText("SAR 1,23,40", 96).referencePrice, "");
});
