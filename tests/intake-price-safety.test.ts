import test from "node:test";
import assert from "node:assert/strict";
import { parseProductText } from "../src/lib/intake/product";

// Text-parser fixtures, not evidence of improved optical recognition accuracy.
test("OCR rejects malformed amounts rather than truncating or stripping arbitrary commas", () => {
  for (const text of [
    "SAR 12.345",
    "12.345 SAR",
    "SAR 1.234,50",
    "1.234,50 SAR",
    "SAR 1,,234",
    "SAR 1,23,456",
    "SAR 1.2.3",
    "SAR -49",
    "-49 SAR",
    "SKU49SAR",
    "SAR49sku",
    "USDT 49",
    "49 USDT",
    "SAR 49%",
    "SAR 49٪",
    "SAR 1e3",
    "1e3 SAR",
  ]) {
    const r = parseProductText(text, 99);
    assert.deepEqual(r.extraction?.candidates, [], text);
    assert.equal(r.referencePrice, "", text);
    assert.equal(r.extraction?.needsReview, true, text);
  }
});

test("OCR distinguishes explicit decimal commas from strict thousands grouping and Arabic digits", () => {
  for (const [text, amount, currency] of [
    ["SAR 1,234.50", "1234.50", "SAR"],
    ["SAR 12,34", "12.34", "SAR"],
    ["12,34 SAR", "12.34", "SAR"],
    ["SAR 49,9", "49.9", "SAR"],
    ["SAR 1,234", "1234", "SAR"],
    ["١٬٢٣٤٫٥٠ ر.س", "1234.50", "SAR"],
    ["۱۲۳٫۴۵ SAR", "123.45", "SAR"],
    ["GBP 4.34", "4.34", "GBP"],
    ["49.90 AED", "49.90", "AED"],
  ]) {
    const r = parseProductText(text, 90);
    assert.equal(r.referencePrice, amount, text);
    assert.equal(r.referenceCurrency, currency, text);
  }
});

test("before/after evidence is scoped to each price, not a nearby price or another line", () => {
  for (const text of [
    "Before SAR 99.00\nNow SAR 49.00",
    "Before SAR 99.00 Now SAR 49.00",
    "قبل 99.00 ر.س\nالآن 49.00 ر.س",
  ]) {
    const r = parseProductText(text, 94);
    assert.deepEqual(
      r.extraction?.candidates.map((c) => c.label),
      ["before", "after"],
      text,
    );
    assert.equal(r.referencePrice, "49.00", text);
    assert.equal(r.referenceCurrency, "SAR", text);
  }
  const ambiguous = parseProductText("SAR 49.00\nSAR 39.00", 94);
  assert.equal(ambiguous.referencePrice, "");
  assert.equal(ambiguous.extraction?.needsReview, true);
});

test("invalid/out-of-range OCR confidence never promotes a reference price", () => {
  for (const confidence of [NaN, Infinity, -Infinity, -1, 101]) {
    const r = parseProductText("Summer floral dress\nSAR 49.00", confidence);
    assert.equal(r.referencePrice, "");
    assert.equal(r.name, "");
    assert.equal(r.extraction?.needsReview, true);
    assert.equal(r.extraction?.confidence, 0);
  }
});

test("conflicting labels never promote a single candidate", () => {
  const r = parseProductText("Before / Now SAR 49.00", 99);
  assert.equal(r.extraction?.candidates.length, 1);
  assert.equal(r.referencePrice, "");
  assert.equal(r.extraction?.needsReview, true);
});
