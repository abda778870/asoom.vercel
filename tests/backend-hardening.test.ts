import { confirmedCustomerImage } from "../src/lib/operations/customer-image";
import type { OperationsDatabase } from "../src/lib/operations/database";
import { decodeRasterPreview } from "../src/lib/server/raster-image";
import { body } from "../src/lib/operations/http";
import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { readBoundedResponse } from "../src/lib/server/bounded-response";
import { createWorkBudget } from "../src/lib/server/work-budget";
import { telegramRequest, confirmedDocument } from "../src/lib/telegram-client";
import {
  parsePublicProduct,
  allowedSheinUrl,
} from "../src/lib/intake/link-analysis";
import { productIdentity } from "../src/lib/intake/product";
import { perceptualImageHash } from "../src/lib/intake/image-fingerprint";
import {
  mergeObservedProduct,
  canonicalProduct,
  libraryMatches,
} from "../src/lib/operations/product-intelligence";
import { createSalesFixture } from "./fixtures/sales";
import { newFlow } from "../src/lib/operations/service";
import type { State } from "../src/lib/operations/store";
import { purchaseOverview } from "../src/lib/operations/purchase-overview";
import { starterPolicy, suggestSale } from "../src/lib/intake/smart-pricing";
import { assertPeriod, inPeriod } from "../src/lib/v2/advisor/a1-descriptive";
import { verifyBackup, createBackup } from "../src/lib/v2/backup-restore";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const url = "https://ar.shein.com/Dress-p-12345.html";
const html = (product: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(product)}</script>`;
const product = {
  "@type": "Product",
  name: "Public dress",
  offers: { price: "12.30", priceCurrency: "SAR" },
};

test("public Product prices support simple unit specification and accurate OG provenance, never infer ranges/member prices", () => {
  const result = parsePublicProduct(
    html({
      ...product,
      image: ["http://bad.test/x", "//img.ltwebstatic.com/x.jpg"],
      offers: {
        priceSpecification: {
          "@type": "UnitPriceSpecification",
          price: "12.30",
          priceCurrency: " sar ",
        },
      },
    }),
    url,
  );
  assert.equal(result.referencePrice, "12.30");
  assert.equal(result.referenceCurrency, "SAR");
  assert.equal(result.imageUrl, "https://img.ltwebstatic.com/x.jpg");
  for (const offers of [
    { lowPrice: "12.30", highPrice: "19.30", priceCurrency: "SAR" },
    {
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: "12.30",
        priceCurrency: "SAR",
        validForMemberTier: "VIP",
      },
    },
    [product.offers, { price: "unknown", priceCurrency: "SAR" }],
  ])
    assert.equal(
      parsePublicProduct(html({ ...product, offers }), url).referencePrice,
      undefined,
    );
  const equivalent = parsePublicProduct(
    html({
      ...product,
      offers: [product.offers, { price: "12.3", priceCurrency: "SAR" }],
    }),
    url,
  );
  assert.ok(equivalent.referencePrice);
  const og = parsePublicProduct(
    '<meta property="og:type" content="product"><meta property="og:title" content="Dress"><meta property="product:price:amount" content="12.30"><meta property="product:price:currency" content="SAR">',
    url,
  );
  assert.equal(og.evidence, "Public Open Graph product:price");
  assert.equal(
    parsePublicProduct(" ".repeat(1024 * 1024) + html(product), url)
      .referencePrice,
    undefined,
  );
});

test("product IDs and supplier query identities do not conflate different products", () => {
  for (const link of [
    "https://shein.com/item-p-123bad.html",
    "https://shein.com/?goods_id=abc",
    "https://shein.com/?goods_id=123&goods_id=456",
    "https://shein.com/item-p-123.html?goods_id=456",
  ])
    assert.equal(productIdentity(link)?.productId, undefined, link);
  assert.equal(productIdentity(url)?.productId, "12345");
  assert.throws(
    () => allowedSheinUrl(url + "?q=" + "a".repeat(4096)),
    /URL_LIMIT/,
  );
  const a = { key: "a", url: "https://shop.invalid/item?id=1", at: "" };
  const b = { key: "b", url: "https://shop.invalid/item?id=2", at: "" };
  assert.notEqual(canonicalProduct(a.url), canonicalProduct(b.url));
  assert.deepEqual(libraryMatches(a, [b]), []);
});

test("bounded transport cancels oversized, dishonest-length and stalled streams; exact bytes survive", async () => {
  let cancelled = 0;
  const oversized = new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(5));
      },
      cancel() {
        cancelled++;
      },
    }),
  );
  await assert.rejects(
    () => readBoundedResponse(oversized, 4, 50),
    /BODY_LIMIT/,
  );
  const stalled = new Response(
    new ReadableStream({
      cancel() {
        cancelled++;
      },
    }),
  );
  await assert.rejects(
    () => readBoundedResponse(stalled, 4, 20),
    /BODY_TIMEOUT/,
  );
  const declared = new Response("small", {
    headers: { "content-length": "10000" },
  });
  await assert.rejects(() => readBoundedResponse(declared, 4), /BODY_LIMIT/);
  assert.equal(cancelled, 2);
  assert.deepEqual(
    await readBoundedResponse(new Response(new Uint8Array([1, 2, 3])), 3),
    Buffer.from([1, 2, 3]),
  );
});

test("work budget has no unbounded queue/key growth, isolates actors and releases capacity after failure", async () => {
  let now = 0,
    release!: () => void;
  const budget = createWorkBudget({
    concurrent: 2,
    perActor: 2,
    windowMs: 100,
    maxActors: 2,
    now: () => now,
  });
  const pending = budget.run(
    "a",
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  await assert.rejects(() => budget.run("a", async () => 1), /RESOURCE_BUSY/);
  await assert.rejects(
    () =>
      budget.run("b", async () => {
        throw Error("EXPECTED");
      }),
    /EXPECTED/,
  );
  await assert.rejects(() => budget.run("c", async () => 1), /RESOURCE_BUSY/);
  release();
  await pending;
  assert.equal(await budget.run("a", async () => 2), 2);
  await assert.rejects(() => budget.run("a", async () => 3), /RESOURCE_BUSY/);
  now = 101;
  assert.equal(await budget.run("c", async () => 4), 4);
});

test("Telegram rejects malformed confirmations and bounded error bodies without exposing provider content", async () => {
  for (const bad of [
    { message_id: -1, document: { file_id: "valid_id", file_unique_id: "u" } },
    { message_id: 1, document: { file_id: "valid_id", file_unique_id: "" } },
    {
      message_id: 1,
      document: { file_id: "valid_id", file_unique_id: "u", file_size: -1 },
    },
  ])
    assert.throws(() => confirmedDocument(bad));
  const connection = {
    token: "123456:" + "a".repeat(35),
    chatId: "-100123456789",
  };
  await assert.rejects(
    () =>
      telegramRequest(
        connection,
        "getMe",
        undefined,
        (async () =>
          new Response(
            "PRIVATE_PROVIDER_PAYLOAD".repeat(30000),
          )) as typeof fetch,
      ),
    (error) => {
      assert.doesNotMatch(String(error), /PRIVATE_PROVIDER|123456/);
      return true;
    },
  );
});

test("perceptual hash ignores channel count: an opaque alpha image and RGB representation agree", async () => {
  const pixels = Buffer.alloc(9 * 8 * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 53) % 256;
  const rgb = await sharp(pixels, { raw: { width: 9, height: 8, channels: 3 } })
    .png()
    .toBuffer();
  const alpha = await sharp(rgb).ensureAlpha().png().toBuffer();
  assert.equal(
    await perceptualImageHash(rgb),
    await perceptualImageHash(alpha),
  );
});

function purchaseFixture(count: number): State {
  const data = createSalesFixture(),
    base = data.orders[0];
  data.orders = Array.from({ length: count }, (_, i) => ({
    ...base,
    id: "backend-order-" + i,
    quantity: 1,
    total: 100,
    currency: "SAR" as const,
    pricingMode: "manual" as const,
    items: undefined,
  }));
  data.payments = data.orders.map((o) => ({
    id: "pay-" + o.id,
    orderId: o.id,
    amount: 100,
    createdAt: o.createdAt,
    createdBy: data.profiles[0].id,
  }));
  const state: State = {
    revision: 1,
    data,
    flows: Object.fromEntries(data.orders.map((o) => [o.id, newFlow(o)])),
    grants: [],
  };
  Object.values(state.flows).forEach((f) => {
    f.approved = true;
  });
  return state;
}

test("purchase projection blocks conflicted originals even when fully paid and retains ownership", () => {
  const state = purchaseFixture(2);
  state.originalConflicts = [state.data.orders[0].id];
  const before = JSON.stringify(state);
  const rows = purchaseOverview(state, state.data.profiles[0]).groups.flatMap(
    (g) => g.owners,
  );
  assert.equal(
    rows.find((r) => r.orderId === state.data.orders[0].id)?.eligible,
    false,
  );
  assert.match(
    rows.find((r) => r.orderId === state.data.orders[0].id)!.blockedReason,
    /الأصلية/,
  );
  assert.equal(
    rows.find((r) => r.orderId === state.data.orders[1].id)?.eligible,
    true,
  );
  assert.equal(JSON.stringify(state), before);
});

test("purchase projection indexes payments once rather than rescanning every payment for every order", () => {
  const state = purchaseFixture(300);
  let reads = 0;
  state.data.payments = state.data.payments.map(
    (payment) =>
      new Proxy(payment, {
        get(target, key) {
          if (key === "orderId") reads++;
          return Reflect.get(target, key);
        },
      }),
  );
  const result = purchaseOverview(state, state.data.profiles[0]);
  assert.equal(result.groups.flatMap((g) => g.owners).length, 300);
  assert.ok(reads <= 600, `payment orderId reads: ${reads}`);
});

test("pricing regression/property sweep conserves exact projected profit and rounds only upward to policy step", () => {
  for (let cents = 1; cents < 10000; cents += 37) {
    const amount = (cents / 100).toFixed(2);
    for (const method of ["markup", "margin"] as const) {
      const result = suggestSale(
        {
          ...starterPolicy,
          method,
          minimumProfit: "1.00",
          roundTo: "0.25",
          shipping: "2.50",
          fee: "0.10",
        },
        amount,
        "SAR",
      );
      const sale = BigInt(result.unitPrice.replace(".", ""));
      const profit = BigInt(result.projectedProfit.replace(".", ""));
      assert.equal(sale % BigInt(25), BigInt(0));
      assert.equal(sale - BigInt(cents) - BigInt(260), profit);
      assert.ok(profit >= BigInt(100));
    }
  }
});

test("advisor rejects normalized nonexistent dates and does not extend ISO instant bounds by another day", () => {
  assert.throws(
    () => assertPeriod({ from: "2026-02-30", to: "2026-03-05" }),
    /INVALID_PERIOD/,
  );
  assert.equal(
    inPeriod("2026-11-28T12:00:00Z", { from: "2026-11-01", to: "2026-11-28" }),
    true,
  );
  assert.equal(
    inPeriod("2026-11-29T00:00:00Z", { from: "2026-11-01", to: "2026-11-28" }),
    false,
  );
  assert.equal(
    inPeriod("2026-11-28T12:00:01Z", {
      from: "2026-11-01T00:00:00Z",
      to: "2026-11-28T12:00:00Z",
    }),
    false,
  );
});

test("backup verification fails closed on null, malformed, hidden and duplicate sections even with recomputed content hash", () => {
  const valid = createBackup({
    sections: [{ name: "orders", rows: [{ id: "synthetic" }] }],
    createdAt: "2026-11-28T00:00:00Z",
    legacyPreserved: true,
  });
  assert.equal(verifyBackup(valid).valid, true);
  for (const value of [
    null,
    {},
    { manifest: null, payload: "{}" },
    { ...valid, manifest: { ...valid.manifest, sections: null } },
  ])
    assert.equal(verifyBackup(value).valid, false);
  const parsed = JSON.parse(valid.payload);
  for (const bad of [
    null,
    { ...parsed, sections: [{ name: "orders", rows: null }] },
    { ...parsed, sections: [...parsed.sections, { name: "hidden", rows: [] }] },
    { ...parsed, sections: [...parsed.sections, ...parsed.sections] },
    { ...parsed, createdAt: "2026-11-29T00:00:00Z" },
  ]) {
    const payload = JSON.stringify(bad);
    const manifest = {
      ...valid.manifest,
      contentSha256: createHash("sha256").update(payload).digest("hex"),
    };
    assert.equal(verifyBackup({ payload, manifest }).valid, false);
  }
});

test("current backend branch explicitly disables automatic git deployments without changing main policy", () => {
  const config = JSON.parse(readFileSync("vercel.json", "utf8"));
  assert.deepEqual(config.git.deploymentEnabled, {
    "arena/df1be345-asoom-vercel": false,
    "dev/asoom-ux": false,
  });
  assert.equal(config.framework, "nextjs");
  assert.equal(config.crons[0].schedule, "15 2 * * *");
});

test("price and currency are enriched atomically, never mixed with a different observation", () => {
  const observation = {
    url,
    at: "",
    warning: "",
    referencePrice: "10.00",
    referenceCurrency: "USD",
  };
  assert.deepEqual(
    mergeObservedProduct(
      { referencePrice: "50", referenceCurrency: "" },
      observation,
    ),
    { referencePrice: "50", referenceCurrency: "" },
  );
  assert.deepEqual(
    mergeObservedProduct(
      { referencePrice: "", referenceCurrency: "SAR" },
      observation,
    ),
    { referencePrice: "", referenceCurrency: "SAR" },
  );
  assert.equal(mergeObservedProduct({}, observation).referenceCurrency, "USD");
  assert.equal(mergeObservedProduct({}, observation).referencePrice, "10.00");
});

test("JSON engine ingress is byte-bounded before decoding, rejects arrays and releases stream locks", async () => {
  const huge = new Request("https://fixture.invalid", {
    method: "POST",
    body: "ع".repeat(40000),
  });
  await assert.rejects(() => body(huge), /BODY_LIMIT/);
  assert.equal(huge.body?.locked, false);
  await assert.rejects(
    () =>
      body(
        new Request("https://fixture.invalid", { method: "POST", body: "[]" }),
      ),
    /INVALID_BODY/,
  );
  assert.deepEqual(
    await body(
      new Request("https://fixture.invalid", {
        method: "POST",
        body: '{"amount":"10.00"}',
      }),
    ),
    { amount: "10.00" },
  );
});

test("shared archive validator rejects executable/vector, corrupt raster and pixel bombs, keeps original bytes intact", async () => {
  for (const bytes of [
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    ),
    Buffer.from([255, 216, 255, 0, 1, 2]),
    Buffer.from("MZ fake executable"),
  ])
    await assert.rejects(() =>
      decodeRasterPreview(bytes, "synthetic-image-validation"),
    );
  const original = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const before = Buffer.from(original);
  await assert.rejects(() =>
    decodeRasterPreview(original, "synthetic-image-validation", {
      maxPixels: 100,
    }),
  );
  const decoded = await decodeRasterPreview(
    original,
    "synthetic-image-validation",
  );
  assert.equal(decoded.mime, "image/png");
  assert.equal((await sharp(decoded.thumbnail).metadata()).format, "jpeg");
  assert.deepEqual(original, before);
});

test("Telegram readback refuses truncation and sanitizes failed download URLs", async () => {
  const connection = {
    token: "123456:" + "a".repeat(35),
    chatId: "-100123456789",
  };
  const db = {
    query: async () => ({
      rows: [
        {
          file_id: "synthetic_file",
          bot_id: "123456",
          mime_type: "image/jpeg",
        },
      ],
    }),
  } as unknown as OperationsDatabase;
  for (const broken of [false, true]) {
    const transport = (async (value: unknown) => {
      if (String(value).endsWith("/getFile"))
        return Response.json({
          ok: true,
          result: { file_path: "documents/x.jpg", file_size: 8 },
        });
      if (broken) throw Error("private download failed at " + String(value));
      return new Response(new Uint8Array(4));
    }) as typeof fetch;
    await assert.rejects(
      () => confirmedCustomerImage(db, "own-reference", connection, transport),
      (error) => {
        assert.match(
          String(error),
          broken ? /MEDIA_UNAVAILABLE/ : /MEDIA_SIZE_MISMATCH/,
        );
        assert.doesNotMatch(String(error), /123456|telegram.org/);
        return true;
      },
    );
  }
});
