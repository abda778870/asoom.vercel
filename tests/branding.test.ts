import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import sharp from "sharp";
import { BRAND_NAME, BRAND_MARK, BRAND_THEME_COLOR } from "../src/lib/brand";
import { createInitialData, LOCAL_DATA_KEY } from "./helpers/legacy-local-data";
import { invoiceText } from "../src/lib/domain";
import { createSalesFixture } from "./fixtures/sales";

test("the install name, theme and icon assets use ASOOM WORLDS directly", async () => {
  const manifest = JSON.parse(
    readFileSync("public/manifest.webmanifest", "utf8"),
  );
  assert.equal(manifest.name, BRAND_NAME);
  assert.equal(manifest.short_name, BRAND_NAME);
  assert.equal(manifest.theme_color, BRAND_THEME_COLOR);
  for (const icon of manifest.icons) {
    const path = `public${new URL(icon.src, "https://example.test").pathname}`;
    assert.ok(existsSync(path));
    const metadata = await sharp(path).metadata();
    assert.equal(`${metadata.width}x${metadata.height}`, icon.sizes);
    assert.equal(metadata.format, "png");
  }
});

test("the floral A is a self-contained scalable mark, not the old shopping bag", () => {
  const mark = readFileSync(`public${BRAND_MARK}`, "utf8");
  assert.match(mark, /viewBox="0 0 300 300"/);
  assert.match(mark, /id="bloom"/);
  assert.match(mark, /id="leaf"/);
  assert.match(mark, /fill-rule="evenodd"/);
  assert.doesNotMatch(mark, /<script|<foreignObject|<image|<text/);
});

test("WhatsApp invoices contain the new direct brand, never the former system title", () => {
  const data = createSalesFixture();
  const text = invoiceText(data.orders[0], data.customers[0], data.payments);
  assert.ok(text.startsWith(`*${BRAND_NAME}*`));
  assert.doesNotMatch(text, /نظام أسوم/);
  assert.match(text, /AS-1048/);
});

test("the rebrand never changes the owner's storage key or adds any business records", () => {
  assert.equal(LOCAL_DATA_KEY, "asoom-sales-v2");
  const data = createInitialData();
  for (const key of [
    "customers",
    "orders",
    "payments",
    "expenses",
    "activities",
  ] as const)
    assert.equal(data[key].length, 0);
  assert.equal(data.profiles[0].name, "أسوم");
});

test("offline branding is cached explicitly while financial API requests are not cached", () => {
  const sw = readFileSync("public/sw.js", "utf8");
  const page = readFileSync("public/offline.html", "utf8");
  assert.match(page, /ASOOM WORLDS/);
  assert.ok(page.includes(BRAND_MARK));
  assert.ok(sw.includes(BRAND_MARK));
  assert.match(sw, /SHELL_ASSETS.includes\(url.pathname\)/);
  assert.doesNotMatch(sw, /\/api\/data|\/api\/upload/);
});
