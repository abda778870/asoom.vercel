/** Run only against the opt-in LOCAL preview. Never accepts a remote/production URL. */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker } from "tesseract.js";
import { parseProductText } from "../src/lib/intake/product";
import { mkdir, writeFile } from "node:fs/promises";
const base = new URL(process.env.ASOOM_DRILL_URL || "http://127.0.0.1:4100");
if (
  base.protocol !== "http:" ||
  !["127.0.0.1", "localhost"].includes(base.hostname) ||
  base.pathname !== "/" ||
  base.search ||
  base.username ||
  base.password
)
  throw Error("LOCAL_PREVIEW_ONLY");
if (process.env.VERCEL || process.env.VERCEL_ENV === "production")
  throw Error("PRODUCTION_FORBIDDEN");
let cookie = "",
  csrf = "";
const results: { step: string; status: string }[] = [];
const nonce = randomUUID();
async function call(
  path: string,
  method = "GET",
  input?: unknown,
  credentials = { cookie, csrf },
) {
  const raw = input instanceof Uint8Array;
  const r = await fetch(new URL(`/api/operations/${path}`, base), {
    method,
    redirect: "error",
    headers: {
      Origin: base.origin,
      Cookie: credentials.cookie,
      "X-ASOOM-CSRF": credentials.csrf,
      "Content-Type": raw ? "application/octet-stream" : "application/json",
    },
    ...(input === undefined
      ? {}
      : {
          body: raw
            ? new Uint8Array(input as Uint8Array)
            : JSON.stringify(input),
        }),
  });
  const body = await r.json();
  if (path === "login" && r.ok) {
    cookie = r.headers.get("set-cookie")!.split(";")[0];
    csrf = body.csrf;
  }
  return { status: r.status, body, cookie: r.headers.get("set-cookie") };
}
async function ok(
  step: string,
  work: Promise<{ status: number; body: unknown }>,
  status = 200,
) {
  const r = await work;
  assert.equal(r.status, status, `${step}: ${JSON.stringify(r.body)}`);
  results.push({ step, status: "PASS" });
  return r.body as Record<string, unknown>;
}
await ok(
  "isolated-local-login",
  call("login", "POST", {
    username: "preview",
    password: process.env.ASOOM_PREVIEW_PASSWORD || "asoom-preview-2026",
  }),
);
const workspace = (await call("workspace")).body;
assert.equal(workspace.profile.username, "preview");
const orderId = randomUUID(),
  customerId = randomUUID();
await ok(
  "create-isolated-customer",
  call("command", "POST", {
    action: "customer",
    operationId: randomUUID(),
    payload: {
      id: customerId,
      name: "عميلة دورة فعلية معزولة",
      phone: "967700000001",
      city: "اختبار محلي",
      tag: "trusted",
    },
  }),
);
const invite = (await call("intake/admin/invite", "POST", { customerId })).body;
const exchange = await call("intake/customer/exchange", "POST", {
  token: invite.path.split("#token=")[1],
});
assert.equal(exchange.status, 200);
const customer = {
  cookie: exchange.cookie!.split(";")[0],
  csrf: exchange.body.csrf,
};
results.push({ step: "private-customer-intake-session", status: "PASS" });
const image = readFileSync("tests/fixtures/ocr/shein-real-cart-product.png");
const worker = await createWorker(["eng", "ara"], 1, {
  langPath: resolve("public/ocr-assets"),
  cachePath: resolve(".cache"),
});
let extraction: ReturnType<typeof parseProductText>;
try {
  const { data } = await worker.recognize(image);
  extraction = parseProductText(data.text, data.confidence);
} finally {
  await worker.terminate();
}
assert.equal(extraction.size, "22(3XL)");
assert.equal(
  extraction.referencePrice,
  "",
  "Ambiguous crossed-out prices must not become approved sale prices",
);
results.push({ step: "real-image-ocr-without-invented-price", status: "PASS" });
const firstItem = randomUUID(),
  secondItem = randomUUID();
const upload = await call(
  "intake/customer/upload/init",
  "POST",
  {
    id: firstItem,
    size: image.length,
    sha256: createHash("sha256").update(image).digest("hex"),
  },
  customer,
);
assert.equal(upload.status, 200);
for (let n = 0; n < Math.ceil(image.length / upload.body.chunkSize); n++)
  await ok(
    `actual-image-chunk-${n}`,
    call(
      `intake/customer/upload/${firstItem}/chunk/${n}`,
      "PUT",
      image.subarray(
        n * upload.body.chunkSize,
        (n + 1) * upload.body.chunkSize,
      ),
      customer,
    ),
  );
await ok(
  "complete-private-image-upload",
  call("intake/customer/upload/complete", "POST", { id: firstItem }, customer),
);
await ok(
  "receive-ocr-image-and-shein-link",
  call(
    "intake/customer/item",
    "POST",
    {
      ...extraction,
      id: firstItem,
      uploadId: firstItem,
      url: "https://ar.shein.com/Dress-p-123456.html",
      quantity: 2,
      note: "سعر البيع الاختباري يراجعه المدير يدويا، لا تحويل وهمي من مرجع الصورة",
    },
    customer,
  ),
);
await ok(
  "receive-second-shein-product",
  call(
    "intake/customer/item",
    "POST",
    {
      id: secondItem,
      name: "حقيبة اختبار محلي",
      size: "One size",
      color: "Brown",
      url: "https://ar.shein.com/Bag-p-123457.html",
      quantity: 1,
    },
    customer,
  ),
);
await ok(
  "submit-private-intake",
  call(
    "intake/customer/submit",
    "POST",
    { contact: { name: "عميلة تجربة", phone: "٧٧٧٠٠٠٠٠١" } },
    customer,
  ),
);
const privateRequest = await ok(
  "staff-receives-private-contact",
  call("intake/admin/request/" + invite.requestId),
);
assert.deepEqual(privateRequest.contact, {
  name: "عميلة تجربة",
  phone: "777000001",
});
const publicRequest = await ok(
  "customer-contact-is-not-echoed",
  call("intake/customer/request", "GET", undefined, customer),
);
assert.equal("contact" in publicRequest, false);
for (const [itemId, name, unitPrice] of [
  [firstItem, "منتج دورة اختبار معزولة", "100"],
  [secondItem, "حقيبة دورة اختبار معزولة", "50"],
])
  await ok(
    "review-manual-sale-price-" + unitPrice,
    call("intake/admin/price", "POST", {
      requestId: invite.requestId,
      itemId,
      name,
      unitPrice,
      currency: "SAR",
    }),
  );
await ok(
  "create-two-product-order-from-intake",
  call("intake/admin/create-order", "POST", {
    requestId: invite.requestId,
    orderId,
    currency: "SAR",
    departmentId: workspace.data.departments[0].id,
  }),
);
async function panel(section: string) {
  const r = await call("panel?" + new URLSearchParams({ orderId, section }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}
async function execute(
  section: string,
  actionId: string,
  values: Record<string, string> = {},
) {
  const p = await panel(section);
  return call("execute", "POST", {
    orderId,
    section,
    actionId,
    values,
    operationId: randomUUID(),
    revision: p.revision,
  });
}
const pricing = await panel("pricing"),
  lineId = pricing.records[0].id;
await ok(
  "apply-ten-percent-discount",
  execute("pricing", "invoice.price", { basisPoints: "1000" }),
);
await ok(
  "approve-invoice-manually",
  execute("invoices", "invoice.approve", { reason: "دورة تحقق معزولة فقط" }),
);
await ok(
  "unpaid-purchase-rejected",
  execute("purchase", "purchase.reserve", { lineId, quantity: "2" }),
  409,
);
await ok(
  "submit-transfer-proof",
  execute("transfers", "transfer.submit", {
    provider: "isolated-fixture",
    account: "local",
    reference: `DRILL-${nonce}`,
    amount: "225",
  }),
);
let ws = (await call("workspace")).body;
assert.equal(
  ws.data.payments.filter((p: { orderId: string }) => p.orderId === orderId)
    .length,
  0,
);
results.push({ step: "proof-does-not-create-receipt", status: "PASS" });
await ok(
  "duplicate-transfer-rejected",
  execute("transfers", "transfer.submit", {
    provider: "isolated-fixture",
    account: "local",
    reference: `DRILL-${nonce}`,
    amount: "225",
  }),
  409,
);
const transfers = await panel("transfers"),
  transferId = transfers.records[0].id;
const approve = {
  orderId,
  section: "transfers",
  actionId: `transfer.approve:${transferId}`,
  values: {},
  operationId: randomUUID(),
  revision: transfers.revision,
};
await ok("approve-transfer", call("execute", "POST", approve));
await ok("retry-same-financial-operation", call("execute", "POST", approve));
ws = (await call("workspace")).body;
assert.equal(
  ws.data.payments.filter((p: { orderId: string }) => p.orderId === orderId)
    .length,
  1,
);
results.push({ step: "retry-did-not-duplicate-receipt", status: "PASS" });
const plan = await ok("download-admin-connect-plan", call("shein-connect"));
assert.equal(
  (plan.items as { orderId: string }[]).filter((i) => i.orderId === orderId)
    .length,
  2,
);
await ok(
  "reserve-paid-product",
  execute("purchase", "purchase.reserve", { lineId, quantity: "2" }),
);
const reservation = (await panel("purchase")).records[0].id;
await ok(
  "record-manually-confirmed-purchase",
  execute("purchase", `purchase.confirm:${reservation}`, {
    quantity: "2",
    reference: `SUPPLIER-${nonce}`,
  }),
);
await ok(
  "over-shipment-rejected",
  execute("shipping", `parcel.create:${reservation}`, { quantity: "3" }),
  409,
);
await ok(
  "create-shipment",
  execute("shipping", `parcel.create:${reservation}`, { quantity: "2" }),
);
const parcel = (await panel("shipping")).records[0].id;
await ok(
  "unpacked-delivery-rejected",
  execute("shipping", `parcel.deliver:${parcel}`, {
    quantity: "1",
    damaged: "0",
    missing: "0",
  }),
  403,
);
await ok("pack-shipment", execute("shipping", `parcel.pack:${parcel}`));
await ok(
  "partial-delivery",
  execute("shipping", `parcel.deliver:${parcel}`, {
    quantity: "1",
    damaged: "0",
    missing: "0",
  }),
);
ws = (await call("workspace")).body;
assert.equal(
  ws.data.orders.find((o: { id: string }) => o.id === orderId).status,
  "shipping",
);
await ok(
  "deliver-rest-of-first-product",
  execute("shipping", `parcel.deliver:${parcel}`, {
    quantity: "1",
    damaged: "0",
    missing: "0",
  }),
);
// The second product is still outstanding, so full order completion must not be invented.
ws = (await call("workspace")).body;
assert.notEqual(
  ws.data.orders.find((o: { id: string }) => o.id === orderId).status,
  "completed",
);
results.push({
  step: "outstanding-second-product-prevents-completion",
  status: "PASS",
});
const secondLine = pricing.records[1].id;
await ok(
  "reserve-second-product",
  execute("purchase", "purchase.reserve", {
    lineId: secondLine,
    quantity: "1",
  }),
);
const secondReservation = (await panel("purchase")).records.find(
  (r: { id: string }) => r.id !== reservation,
).id;
await ok(
  "confirm-second-product-purchase",
  execute("purchase", `purchase.confirm:${secondReservation}`, {
    quantity: "1",
    reference: `SUPPLIER-SECOND-${nonce}`,
  }),
);
await ok(
  "ship-second-product",
  execute("shipping", `parcel.create:${secondReservation}`, { quantity: "1" }),
);
const secondParcel = (await panel("shipping")).records.find(
  (r: { id: string }) => r.id !== parcel,
).id;
await ok(
  "pack-second-product",
  execute("shipping", `parcel.pack:${secondParcel}`),
);
await ok(
  "deliver-second-product",
  execute("shipping", `parcel.deliver:${secondParcel}`, {
    quantity: "1",
    damaged: "0",
    missing: "0",
  }),
);
ws = (await call("workspace")).body;
assert.equal(
  ws.data.orders.find((o: { id: string }) => o.id === orderId).status,
  "completed",
);
await ok(
  "request-return-of-delivered-item",
  execute("returns", "return.request", {
    lineId,
    quantity: "1",
    reason: "إرجاع اختبار معزول",
  }),
);
const ret = (await panel("returns")).records[0];
assert.match(ret.detail, /90/);
await ok("approve-return", execute("returns", `return.approve:${ret.id}`));
await ok(
  "settle-refund",
  execute("returns", `return.settle:${ret.id}`, {
    reference: `REFUND-${nonce}`,
  }),
);
await ok(
  "excess-return-rejected",
  execute("returns", "return.request", {
    lineId,
    quantity: "2",
    reason: "محاولة تجاوز اختبارية",
  }),
  409,
);
const advisor = await panel("advisor");
assert.equal(advisor.actions.length, 0);
results.push({ step: "advisor-is-read-only", status: "PASS" });
const output =
  process.env.ASOOM_DRILL_REPORT ||
  ".cache/system-completion/live-workflow.json";
await mkdir(new URL(".", new URL(`file://${process.cwd()}/${output}`)), {
  recursive: true,
});
await writeFile(
  output,
  JSON.stringify(
    {
      scope:
        "Real local Next.js HTTP + isolated PGlite; no external supplier/payment/Telegram calls",
      orderId,
      results,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({ passed: results.length, report: output, orderId }, null, 2),
);
