import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  allowedSheinUrl,
  allowedProductImageUrl,
  fetchProductImage,
  parsePublicProduct,
  observePublicLink,
} from "../src/lib/intake/link-analysis";
import {
  starterPolicy,
  suggestSale,
  validatePricingPolicy,
} from "../src/lib/intake/smart-pricing";
import {
  canonicalProduct,
  libraryMatches,
  effectivePolicy,
} from "../src/lib/operations/product-intelligence";
import { operationsHttp } from "../src/lib/operations/http";
import { newFlow, executeEngine } from "../src/lib/operations/service";
import { operationsDb, readState } from "../src/lib/operations/store";
import {
  notificationSnapshots,
  collectNotifications,
  sendPendingNotifications,
} from "../src/lib/operations/smart-notifications";
import { customerAnswers } from "../src/lib/operations/customer-answers";
import { actionableRecommendations } from "../src/lib/operations/actionable-advisor";
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-smart-"),
);
after(async () => {
  await (await operationsDb()).close();
});
const url = "https://ar.shein.com/Dress-p-12345.html";
test("SHEIN public metadata: exact unambiguous observation, category and CDN reference; no ambiguous price or related-item guessing", () => {
  const html = (p: unknown) =>
    `<script type="application/ld+json">${JSON.stringify(p)}</script>`;
  const product = {
    "@type": "Product",
    name: "<b>فستان</b>",
    category: "Women / Dresses",
    sku: "AB12",
    image: ["https://img.ltwebstatic.com/image.webp"],
    offers: { price: "12.34", priceCurrency: "SAR" },
  };
  const result = parsePublicProduct(html(product), url, "2026-11-28T00:00:00Z");
  assert.equal(result.name, "فستان");
  assert.equal(result.category, "Women / Dresses");
  assert.equal(result.referencePrice, "12.34");
  assert.match(result.imageUrl!, /ltwebstatic/);
  assert.equal(
    parsePublicProduct(html([product, product]), url).referencePrice,
    undefined,
  );
  assert.equal(
    parsePublicProduct(
      html({
        ...product,
        offers: [product.offers, { price: "15", priceCurrency: "USD" }],
      }),
      url,
    ).referencePrice,
    undefined,
  );
  assert.equal(
    parsePublicProduct(html({ ...product, image: "https://127.0.0.1/x" }), url)
      .imageUrl,
    undefined,
  );
  assert.equal(
    parsePublicProduct(
      "<script type='application/ld+json'>{invalid</script>",
      url,
    ).name,
    undefined,
  );
  const og = parsePublicProduct(
    `<meta content="product" property="og:type"><meta property="og:title" content="Dress &amp; Belt"><meta property="og:image" content="https://img.ltwebstatic.com/a.jpg"><meta property="product:price:amount" content="10.20"><meta property="product:price:currency" content="SAR">`,
    url,
  );
  assert.equal(og.name, "Dress & Belt");
  assert.equal(og.referencePrice, "10.20");
});
test("public link/image SSRF, redirect, MIME and bounded body controls fail closed; blocked SHEIN remains honest", async () => {
  for (const u of [
    "http://shein.com/a",
    "https://shein.com.evil.test/a",
    "https://shein.com@127.0.0.1/a",
    "https://127.0.0.1/",
    "https://shein.com:8443/",
  ])
    assert.throws(() => allowedSheinUrl(u));
  for (const u of [
    "https://ltwebstatic.com.evil.test/x",
    "http://img.ltwebstatic.com/a.jpg",
    "https://user:pass@img.ltwebstatic.com/x",
    "https://[::1]/x",
  ])
    assert.throws(() => allowedProductImageUrl(u));
  let calls = 0;
  const blocked = (async () => {
    calls++;
    return new Response(null, {
      status: 302,
      headers: { location: "https://127.0.0.1/private" },
    });
  }) as typeof fetch;
  const fallback = await observePublicLink(url, blocked);
  assert.equal(calls, 1);
  assert.equal(fallback.referencePrice, undefined);
  assert.match(fallback.warning, /تعذر/);
  await assert.rejects(() =>
    fetchProductImage("https://img.ltwebstatic.com/x", blocked),
  );
  assert.equal(calls, 2);
  await assert.rejects(() =>
    fetchProductImage(
      "https://img.ltwebstatic.com/x",
      (async () =>
        new Response("<svg/>", {
          headers: { "content-type": "image/svg+xml" },
        })) as typeof fetch,
    ),
  );
  const huge = await observePublicLink(
    url,
    (async () =>
      new Response("a".repeat(1024 * 1024 + 1), {
        headers: { "content-type": "text/html" },
      })) as typeof fetch,
  );
  assert.equal(huge.name, undefined);
  const bytes = await fetchProductImage(
    "https://img.ltwebstatic.com/x",
    (async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "image/jpeg" },
      })) as typeof fetch,
  );
  assert.equal(bytes.length, 3);
});
test("exact smart pricing: markup vs margin, exchange, upward increments, minimum profit, unknown rates and precision", () => {
  assert.equal(suggestSale(starterPolicy, "100", "SAR").unitPrice, "120.00");
  assert.equal(
    suggestSale({ ...starterPolicy, method: "margin" }, "100", "SAR").unitPrice,
    "125.00",
  );
  const p = {
    ...starterPolicy,
    shipping: "5",
    fee: "2",
    rates: { SAR: "1", USD: "3.75" },
    roundTo: "1",
  };
  assert.equal(suggestSale(p, "10", "USD").unitPrice, "54.00");
  assert.equal(
    suggestSale({ ...starterPolicy, minimumProfit: "10" }, "1", "SAR")
      .unitPrice,
    "11.00",
  );
  assert.equal(
    suggestSale(
      {
        ...starterPolicy,
        currency: "YER",
        rates: { YER: "1", SAR: "140" },
        roundTo: "100",
      },
      "1.10",
      "SAR",
    ).unitPrice,
    "200",
  );
  assert.throws(() => suggestSale(starterPolicy, "10", "GBP"), /RATE_MISSING/);
  assert.throws(() => suggestSale(starterPolicy, "1.123", "SAR"), /PRECISION/);
  assert.throws(() =>
    validatePricingPolicy({
      ...starterPolicy,
      method: "margin",
      profitBps: 10000,
    }),
  );
  assert.throws(() =>
    validatePricingPolicy({ ...starterPolicy, rates: { SAR: "2" } }),
  );
});
test("library matches normalize product identity, preserve variants and require review even with exact hashes", () => {
  assert.equal(canonicalProduct(url + "?utm_source=test"), "SHEIN:12345");
  const a = {
    key: "a",
    url,
    sku: "ab12",
    name: "Dress name",
    size: "M",
    color: "Black",
    sha256: "a".repeat(64),
    imageHash: "a".repeat(16),
    at: "now",
  };
  const matches = libraryMatches(a, [
    {
      ...a,
      key: "b",
      url: "https://us.shein.com/Other-p-12345.html",
      size: "L",
    },
  ]);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].variant, false);
  assert.equal(matches[0].reviewRequired, true);
  assert.ok(matches[0].reasons.length >= 4);
});
let cookie = "",
  csrf = "";
async function call(path: string, input?: unknown) {
  const r = await operationsHttp(
    new Request("http://smart.invalid/api/operations/" + path, {
      method: input ? "POST" : "GET",
      headers: {
        Host: "smart.invalid",
        Origin: "http://smart.invalid",
        Cookie: cookie,
        "X-ASOOM-CSRF": csrf,
        "Content-Type": "application/json",
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    }),
    path.split("?")[0].split("/"),
  );
  return { r, b: await r.json() };
}
test("actual authenticated HTTP: prospective policy versions/overrides, intake suggestions, no invoice mutation, cursor persisted separately, customer-safe factual answers and durable notification outbox", async () => {
  let result = await call("login", {
    username: "preview",
    password: "asoom-preview-2026",
  });
  assert.equal(result.r.status, 200);
  cookie = result.r.headers.get("set-cookie")!.split(";")[0];
  csrf = result.b.csrf;
  const initial = await readState(),
    actor = initial.data.profiles.find((p) => p.username === "preview")!,
    customerId = initial.data.customers[0].id,
    orderId = randomUUID();
  initial.data.orders = [
    {
      id: orderId,
      number: 1001,
      customerId,
      departmentId: initial.data.departments[0].id,
      product: "منتج اختبار",
      details: "المقاس: M · اللون: Black · " + url,
      batch: "",
      quantity: 1,
      total: 100,
      cost: 50,
      currency: "SAR",
      status: "pending",
      paymentMethod: "full",
      createdAt: new Date().toISOString(),
      createdBy: actor.id,
      items: [
        {
          name: "منتج اختبار",
          details: "المقاس: M · اللون: Black · " + url,
          quantity: 1,
          unitPrice: 100,
        },
      ],
      pricingMode: "per_item",
    },
  ];
  initial.flows[orderId] = newFlow(initial.data.orders[0]);
  executeEngine(initial, actor, {
    orderId,
    section: "pricing",
    revision: String(initial.revision),
    actionId: "invoice.approve",
    values: { reason: "اختبار اقتراح مستقل" },
  });
  initial.data.payments = [
    {
      id: randomUUID(),
      orderId,
      amount: 100,
      createdAt: new Date().toISOString(),
      createdBy: actor.id,
    },
  ];
  await (
    await operationsDb()
  ).query("update workspace set body=$1 where id=1", [JSON.stringify(initial)]);
  const before = await readState();
  result = await call("intelligence/settings", {
    scope: "global",
    policy: starterPolicy,
    version: 0,
    operationId: randomUUID(),
  });
  assert.equal(result.r.status, 200, JSON.stringify(result.b));
  result = await call("intelligence/settings", {
    scope: "global",
    policy: starterPolicy,
    version: 0,
    operationId: randomUUID(),
  });
  assert.notEqual(result.r.status, 200);
  result = await call("intelligence/settings", {
    scope: "customer:" + customerId,
    policy: { ...starterPolicy, profitBps: 3000 },
    version: 1,
    operationId: randomUUID(),
  });
  assert.equal(result.r.status, 200);
  const afterSettings = await readState();
  assert.equal(
    effectivePolicy(afterSettings, customerId, "test").policy?.profitBps,
    3000,
  );
  assert.deepEqual(afterSettings.data.orders, before.data.orders);
  assert.deepEqual(afterSettings.data.payments, before.data.payments);
  const db = await operationsDb();
  const { intakeSchema } = await import("../src/lib/operations/intake");
  await intakeSchema();
  const requestId = randomUUID(),
    itemId = randomUUID();
  await db.query("insert into intake_requests(id,customer_id) values($1,$2)", [
    requestId,
    customerId,
  ]);
  await db.query(
    "insert into intake_items(id,request_id,body) values($1,$2,$3)",
    [
      itemId,
      requestId,
      JSON.stringify({
        name: "فستان اختبار",
        url,
        size: "M",
        color: "Black",
        referencePrice: "100",
        referenceCurrency: "SAR",
        quantity: 1,
      }),
    ],
  );
  const analysisCommand = {
    requestId,
    itemId,
    operationId: randomUUID(),
    fetchLink: false,
  };
  result = await call("intelligence/analyze", analysisCommand);
  assert.equal(result.r.status, 200, JSON.stringify(result.b));
  assert.equal(result.b.proposal.unitPrice, "130.00");
  assert.match(result.b.policyScope, /customer:/);
  const replay = await call("intelligence/analyze", analysisCommand);
  assert.equal(replay.r.status, 200);
  assert.deepEqual(
    replay.b,
    result.b,
    "retry reuses durable complete analysis evidence",
  );
  const reused = await call("intelligence/analyze", {
    ...analysisCommand,
    fetchLink: true,
  });
  assert.equal(reused.r.status, 409);
  assert.equal(reused.b.error, "OPERATION_REUSED");
  const after = await readState();
  assert.deepEqual(after.data.orders, before.data.orders);
  assert.deepEqual(after.data.payments, before.data.payments);
  assert.ok(after.intelligence?.library[requestId + ":" + itemId]);
  await db.query(
    "update intake_items set body=jsonb_set(body,'{url}',$1::jsonb) where request_id=$2 and id=$3",
    [JSON.stringify("https://example.org/product"), requestId, itemId],
  );
  const other = await call("intelligence/analyze", {
    requestId,
    itemId,
    operationId: randomUUID(),
    fetchLink: true,
  });
  assert.equal(other.r.status, 200);
  assert.equal(other.b.proposal.unitPrice, "130.00");
  assert.match(other.b.observation.warning, /دون جلبها/);
  result = await call("intelligence/library?q=" + encodeURIComponent("فستان"));
  assert.equal(result.b.count, 1);
  result = await call("purchase-journey");
  assert.equal(result.r.status, 200);
  assert.ok(
    result.b.rows.length > 0,
    "eligible paid owner appears in purchase journey",
  );
  if (result.b.rows.length) {
    const row = result.b.rows[0];
    assert.deepEqual(
      row.group.owners,
      [],
      "journey payload does not duplicate the entire owner group per row",
    );
    const save = await call("purchase-journey", {
      version: 0,
      currentId: row.id,
      reviewedId: row.id,
      operationId: randomUUID(),
    });
    assert.equal(save.r.status, 200, JSON.stringify(save.b));
    assert.equal((await call("purchase-journey")).b.saved.currentId, row.id);
    const listed = (await call("purchase-overview")).b;
    const ticket = listed.groups[0].owners[0].ticket;
    assert.match(ticket, /^[a-f0-9]{64}$/);
    const mark = {
      operationId: randomUUID(),
      version: listed.cartVersion,
      ticket,
      status: "added",
    };
    const applied = await call("purchase-journey", mark);
    assert.equal(applied.r.status, 200);
    assert.equal(
      (await call("purchase-journey", mark)).b.version,
      applied.b.version,
    );
    assert.notEqual(
      (
        await call("purchase-journey", {
          ...mark,
          status: "pending",
          operationId: randomUUID(),
        })
      ).r.status,
      200,
    );
    for (const change of [{ ticket: "stale" }, { status: "paid" }])
      assert.notEqual(
        (
          await call("purchase-journey", {
            ...mark,
            version: applied.b.version,
            ...change,
            operationId: randomUUID(),
          })
        ).r.status,
        200,
      );
    assert.equal(
      (await call("purchase-overview")).b.groups[0].owners[0].cartStatus,
      "added",
    );
    assert.deepEqual((await readState()).data.payments, before.data.payments);
    assert.deepEqual(
      (await readState()).flows[orderId].reservations,
      before.flows[orderId].reservations,
    );
    assert.deepEqual((await readState()).data.orders, before.data.orders);
  }
  const answers = customerAnswers(after, orderId);
  assert.equal(answers.length, 5);
  assert.ok(!JSON.stringify(answers).includes("supplier"));
  assert.ok(answers.every((a) => a.answer.length > 20));
  const recommendations = actionableRecommendations(after, {
    from: "2000-01-01T00:00:00Z",
    to: "2099-12-31T23:59:59Z",
  });
  assert.ok(recommendations.length);
  assert.ok(recommendations.every((r) => r.reason && r.action && r.href));
  // Enable baselines existing orders without sending history.
  result = await call("notifications/settings", { enabled: true });
  assert.equal(result.r.status, 200);
  assert.equal(await collectNotifications(), 0);
  const mutable = await readState();
  mutable.data.orders[0].status =
    mutable.data.orders[0].status === "pending" ? "shipping" : "pending";
  await db.query("update workspace set body=$1 where id=1", [
    JSON.stringify(mutable),
  ]);
  assert.equal(await collectNotifications(), 1);
  assert.equal(await collectNotifications(), 0);
  assert.ok(notificationSnapshots(mutable).length);
  const connection = { token: "123456:" + "a".repeat(30), chatId: "-123456" };
  let sent = 0;
  const confirmed = (async () => {
    sent++;
    return new Response(
      JSON.stringify({ ok: true, result: { message_id: 123 } }),
    );
  }) as typeof fetch;
  assert.equal(await sendPendingNotifications(connection, confirmed), 1);
  assert.equal(await sendPendingNotifications(connection, confirmed), 0);
  assert.equal(sent, 1);
  const m2 = await readState();
  m2.data.orders[0].status = "completed";
  await db.query("update workspace set body=$1 where id=1", [
    JSON.stringify(m2),
  ]);
  assert.equal(await collectNotifications(), 1);
  assert.equal(
    await sendPendingNotifications(connection, (async () => {
      sent++;
      throw Error("timeout");
    }) as typeof fetch),
    0,
  );
  assert.equal(await sendPendingNotifications(connection, confirmed), 0);
  assert.equal(sent, 2);
  assert.equal(
    (
      await db.query(
        "select state from smart_notification_outbox where state='uncertain'",
      )
    ).rows.length,
    1,
  );
  assert.equal(actor.role, "admin");
});
