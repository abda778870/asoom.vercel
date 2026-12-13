// Actual Tesseract recognizes a cropped REAL public SHEIN screenshot, not mocked OCR output.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { createWorker } from "tesseract.js";
import { parseProductText } from "../src/lib/intake/product";
test(
  "real SHEIN screenshot crop: both actual prices and selected variant, ambiguous price is never approved",
  { timeout: 60000 },
  async () => {
    execFileSync(process.execPath, ["scripts/prepare-ocr-assets.mjs"]);
    const worker = await createWorker(["eng", "ara"], 1, {
      langPath: resolve("public/ocr-assets"),
      cachePath: resolve(".cache"),
    });
    try {
      const { data } = await worker.recognize(
        "tests/fixtures/ocr/shein-real-cart-product.png",
      );
      const result = parseProductText(data.text, data.confidence);
      assert.ok(
        data.confidence > 50,
        `actual engine confidence ${data.confidence}`,
      );
      assert.ok(
        result.extraction?.candidates.some(
          (c) => c.currency === "GBP" && c.amount === "4.34",
        ),
      );
      assert.ok(
        result.extraction?.candidates.some(
          (c) => c.currency === "GBP" && c.amount === "16.99",
        ),
      );
      assert.equal(result.size, "22(3XL)");
      assert.equal(result.color, "Black");
      assert.equal(result.extraction?.needsReview, true);
      assert.equal(result.referencePrice, "");
      assert.equal(
        result.extraction?.codes.length,
        0,
        "do not invent codes absent from the image",
      );
    } finally {
      await worker.terminate();
    }
  },
);

test(
  "real single visible-price crop: exact GBP candidate, actual confidence retained, absent product fields never invented",
  { timeout: 60000 },
  async () => {
    execFileSync(process.execPath, ["scripts/prepare-ocr-assets.mjs"]);
    const worker = await createWorker(["eng", "ara"], 1, {
      langPath: resolve("public/ocr-assets"),
      cachePath: resolve(".cache"),
    });
    try {
      const { data } = await worker.recognize(
        "tests/fixtures/ocr/shein-real-current-price-crop.png",
      );
      const result = parseProductText(data.text, data.confidence);
      assert.equal(result.extraction?.candidates.length, 1);
      assert.equal(result.extraction?.candidates[0].currency, "GBP");
      assert.equal(result.extraction?.candidates[0].amount, "4.34");
      assert.equal(result.extraction?.confidence, data.confidence);
      assert.equal(result.extraction?.source, "browser-ocr-unverified");
      assert.ok(result.extraction?.at);
      assert.equal(result.name, "");
      assert.equal(result.size, "");
      assert.equal(result.color, "");
      assert.equal(result.sku, "");
      assert.deepEqual(result.extraction?.discounts, []);
      assert.deepEqual(result.extraction?.codes, []);
      if (data.confidence < 75) {
        assert.equal(result.referencePrice, "");
        assert.equal(result.extraction?.needsReview, true);
      }
    } finally {
      await worker.terminate();
    }
  },
);
