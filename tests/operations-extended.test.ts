import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { verifyBackup } from "../src/lib/v2/backup-restore";
import { runInNewContext } from "node:vm";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { operationsHttp } from "../src/lib/operations/http";
import { operationsDb, readState } from "../src/lib/operations/store";
import { runScheduled } from "../src/lib/operations/scheduler";
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-extended-"),
);
after(async () => {
  await (await operationsDb()).close();
});
let cookie = "",
  csrf = "";
async function call(
  path: string,
  method = "GET",
  input?: unknown,
  cred = { cookie, csrf },
) {
  const response = await operationsHttp(
    new Request("http://extended.invalid/api/operations/" + path, {
      method,
      headers: {
        Host: "extended.invalid",
        Origin: "http://extended.invalid",
        Cookie: cred.cookie,
        "X-ASOOM-CSRF": cred.csrf,
        ...(input instanceof Uint8Array
          ? {}
          : { "Content-Type": "application/json" }),
      },
      ...(input === undefined
        ? {}
        : {
            body:
              input instanceof Uint8Array
                ? new Uint8Array(input)
                : JSON.stringify(input),
          }),
    }),
    path.split("?")[0].split("/"),
  );
  const type = response.headers.get("content-type") || "";
  return {
    status: response.status,
    body: type.includes("json")
      ? await response.json()
      : new Uint8Array(await response.arrayBuffer()),
    cookie: response.headers.get("set-cookie"),
  };
}
async function login() {
  const r = await call("login", "POST", {
    username: "preview",
    password: "asoom-preview-2026",
  });
  assert.equal(r.status, 200);
  cookie = r.cookie!.split(";")[0];
  csrf = r.body.csrf;
}
async function createOrder(total = 200) {
  const workspace = await call("workspace"),
    data = workspace.body.data,
    id = randomUUID();
  const r = await call("command", "POST", {
    action: "order",
    operationId: randomUUID(),
    payload: {
      id,
      customerId: data.customers[0].id,
      departmentId: data.departments[0].id,
      pricingMode: "per_item",
      items: [
        {
          name: "اختبار عمليات متقدمة",
          details: "fixture",
          quantity: 2,
          unitPrice: total / 2,
        },
      ],
      total,
      cost: null,
      currency: "SAR",
      initialPaid: 0,
      paymentMethod: "delivery",
      status: "pending",
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return id;
}
async function engine(
  orderId: string,
  section: string,
  actionId: string,
  values: Record<string, string> = {},
) {
  const panel = await call(
    "panel?" + new URLSearchParams({ orderId, section }),
  );
  return call("execute", "POST", {
    orderId,
    section,
    actionId,
    values,
    revision: panel.body.revision,
    operationId: randomUUID(),
  });
}
async function adv(
  orderId: string,
  actionId: string,
  values: Record<string, string> = {},
  operationId = randomUUID(),
) {
  const panel = await call("advanced?orderId=" + orderId);
  assert.equal(panel.status, 200, JSON.stringify(panel.body));
  return call("advanced", "POST", {
    orderId,
    actionId,
    values,
    revision: panel.body.revision,
    operationId,
  });
}
const ok = (r: { status: number; body: unknown }) =>
  assert.equal(r.status, 200, JSON.stringify(r.body));
test("extended financial transactions: excess liability, scoped wallet, approved FX, supplier settlement and A3–A5 scheduling", async () => {
  await login();
  const id = await createOrder();
  ok(
    await engine(id, "invoices", "invoice.approve", {
      reason: "اعتماد اختبار دون إنتاج",
    }),
  );
  ok(
    await call("command", "POST", {
      action: "payment",
      operationId: randomUUID(),
      payload: { orderId: id, amount: 250 },
    }),
  );
  let panel = (await call("advanced?orderId=" + id)).body;
  assert.equal(panel.facts.excess, "50.00 SAR");
  ok(
    await adv(id, "excess.wallet", {
      amount: "20",
      reference: "EX-W-01",
      consent: "موافقة العميلة الموثقة 20 SAR إلى المحفظة",
    }),
  );
  panel = (await call("advanced?orderId=" + id)).body;
  assert.equal(panel.facts.wallet, "20.00 SAR");
  assert.equal(panel.facts.excess, "30.00 SAR");
  assert.equal(
    (
      await adv(id, "wallet.withdraw", {
        amount: "21",
        reference: "BAD-OVER",
        consent: "طلب العميلة",
      })
    ).status,
    409,
  );
  ok(
    await adv(id, "wallet.withdraw", {
      amount: "5",
      reference: "WITHDRAW-01",
      consent: "طلب العميلة على 5 SAR",
    }),
  );
  assert.equal(
    (
      await adv(id, "wallet.withdraw", {
        amount: "5",
        reference: "WITHDRAW-01",
        consent: "طلب العميلة على 5 SAR",
      })
    ).status,
    409,
  );
  const id2 = await createOrder(100);
  ok(
    await engine(id2, "invoices", "invoice.approve", {
      reason: "اعتماد الاختبار الثاني",
    }),
  );
  ok(
    await adv(id2, "wallet.pay", {
      amount: "5",
      reference: "W-PAY-01",
      consent: "تطبيق 5 SAR لهذا الطلب",
    }),
  );
  assert.equal(
    (await call("workspace")).body.data.payments.filter(
      (p: { orderId: string }) => p.orderId === id2,
    )[0].amount,
    5,
  );
  ok(
    await adv(id, "excess.refund", { amount: "30", reference: "EX-REFUND-01" }),
  );
  assert.equal(
    (await call("advanced?orderId=" + id)).body.facts.excess,
    "0.00 SAR",
  );
  ok(
    await adv(id2, "fx.freeze", {
      to: "USD",
      numerator: "375",
      denominator: "100",
      reference: "سعر يدوي معتمد 3.75",
    }),
  );
  panel = (await call("advanced?orderId=" + id2)).body;
  const fx = panel.fx.find(
    (x: { from: string; to: string }) => x.from === "USD" && x.to === "SAR",
  );
  ok(
    await adv(id2, "fx.receive:" + fx.id, {
      amount: "10",
      provider: "MANUAL",
      account: "A",
      reference: "FX-TRANSFER-01",
    }),
  );
  assert.equal(
    (await call("workspace")).body.data.payments
      .filter((p: { orderId: string }) => p.orderId === id2)
      .reduce((n: number, p: { amount: number }) => n + p.amount, 0),
    42.5,
  );
  assert.equal(
    (
      await engine(id2, "transfers", "transfer.submit", {
        amount: "10",
        provider: "MANUAL",
        account: "A",
        reference: "FX-TRANSFER-01",
      })
    ).status,
    409,
  );
  const lineId = (await readState()).flows[id].lines[0].lineId;
  ok(
    await engine(id, "purchase", "purchase.reserve", { lineId, quantity: "2" }),
  );
  const state = await readState();
  const reservation = state.flows[id].reservations[0];
  ok(
    await engine(id, "purchase", "purchase.confirm:" + reservation.id, {
      quantity: "2",
      reference: "SUP-EXT-01",
    }),
  );
  const invoice = {
    reference: "SUP-INVOICE-01",
    lines: JSON.stringify([{ lineId, amount: "150" }]),
    total: "141",
    coupon: "10",
    shared: "10",
  };
  assert.equal((await adv(id, "supplier.match", invoice)).status, 409);
  invoice.total = "140";
  ok(await adv(id, "supplier.match", invoice));
  assert.equal(
    (await readState()).data.orders.find((o) => o.id === id)!.cost,
    150,
  );
  assert.equal((await readState()).flows[id].price.netTotal.minor, "20000");
  assert.equal((await adv(id, "supplier.match", invoice)).status, 409);
  ok(
    await engine(id, "shipping", "parcel.create:" + reservation.id, {
      quantity: "2",
    }),
  );
  const parcel = (await readState()).flows[id].parcels[0];
  ok(await engine(id, "shipping", "parcel.pack:" + parcel.id));
  ok(
    await engine(id, "shipping", "parcel.deliver:" + parcel.id, {
      quantity: "2",
      damaged: "0",
      missing: "0",
    }),
  );
  ok(
    await engine(id, "returns", "return.request", {
      lineId,
      quantity: "1",
      reason: "مرتجع اختبار موثق",
    }),
  );
  const returned = (await readState()).flows[id].returns[0];
  ok(await engine(id, "returns", "return.approve:" + returned.id));
  const invFx = (await call("advanced?orderId=" + id)).body.fx.find(
    (x: { from: string; to: string }) => x.from === "SAR" && x.to === "USD",
  );
  ok(
    await adv(id, "refund.fx:" + returned.id, {
      fxId: invFx.id,
      reference: "REFUND-USD-01",
      consent: "موافقة العميلة على 26.67 USD بسعر مجمد",
    }),
  );
  const settled = (await readState()).advanced!.refunds[0];
  assert.equal(settled.result.totalRefund.minor, "2667");
  ok(await adv(id, "opportunity.generate"));
  ok(await adv(id, "opportunity.generate"));
  panel = (await call("advanced?orderId=" + id)).body;
  assert.equal(panel.suggestions.length, 1);
  ok(
    await adv(id, "opportunity.decide:" + panel.suggestions[0].key, {
      decision: "accepted",
      note: "قبول للمراجعة دون تعديل تلقائي",
    }),
  );
  const day = new Date().toISOString().slice(0, 10);
  ok(
    await adv(id, "target.create", {
      kind: "sales",
      amount: "300",
      from: day,
      to: day,
    }),
  );
  panel = (await call("advanced?orderId=" + id)).body;
  assert.equal(panel.targets[0].progress.varianceMinor, "-10000");
  assert.equal(panel.facts.profit, "-5000");
  assert.equal(
    (
      await adv(id, "campaign.approve", {
        name: "اختبار حملة",
        template: "T1",
        message: "نص معتمد غير مرسل",
      })
    ).status,
    409,
  );
  ok(
    await adv(id, "consent.marketing", {
      granted: "yes",
      reference: "وثيقة موافقة تسويق صريحة",
    }),
  );
  ok(
    await adv(id, "campaign.approve", {
      name: "اختبار حملة",
      template: "T1",
      message: "نص معتمد غير مرسل",
    }),
  );
  panel = (await call("advanced?orderId=" + id)).body;
  assert.equal(panel.campaigns[0].eligible.length, 1);
  assert.equal(panel.campaigns[0].delivery.delivered, 0);
  ok(
    await adv(id, "consent.marketing", {
      granted: "no",
      reference: "طلب انسحاب صريح",
    }),
  );
  panel = (await call("advanced?orderId=" + id)).body;
  assert.equal(panel.campaigns[0].eligible.length, 0);
  ok(
    await adv(id, "target.create", {
      kind: "profit",
      amount: "50",
      from: day,
      to: day,
    }),
  );
  assert.equal(
    (await call("advanced?orderId=" + id)).body.targets[1].progress
      .varianceMinor,
    "-10000",
  );
  assert.equal(
    (
      await call("advanced/share", "POST", {
        orderId: id,
        campaignId: panel.campaigns[0].id,
      })
    ).status,
    409,
    "Live consent is rechecked by server before any manual share",
  );
  const campaignId = panel.campaigns[0].id,
    conversion = await createOrder(80);
  ok(
    await engine(conversion, "invoices", "invoice.approve", {
      reason: "اعتماد تحويل لاحق للحملة",
    }),
  );
  ok(
    await call("command", "POST", {
      action: "payment",
      operationId: randomUUID(),
      payload: { orderId: conversion, amount: 80 },
    }),
  );
  const conversionLine = (await readState()).flows[conversion].lines[0].lineId;
  ok(
    await engine(conversion, "purchase", "purchase.reserve", {
      lineId: conversionLine,
      quantity: "2",
    }),
  );
  const reservation2 = (await readState()).flows[conversion].reservations[0];
  ok(
    await engine(
      conversion,
      "purchase",
      "purchase.confirm:" + reservation2.id,
      { quantity: "2", reference: "POST-CAMPAIGN-SUPPLIER" },
    ),
  );
  ok(
    await engine(conversion, "shipping", "parcel.create:" + reservation2.id, {
      quantity: "2",
    }),
  );
  const parcel2 = (await readState()).flows[conversion].parcels[0];
  ok(await engine(conversion, "shipping", "parcel.pack:" + parcel2.id));
  ok(
    await engine(conversion, "shipping", "parcel.deliver:" + parcel2.id, {
      quantity: "2",
      damaged: "0",
      missing: "0",
    }),
  );
  ok(
    await adv(id, "campaign.attribute:" + campaignId, {
      conversionId: conversion,
      evidence: "دليل إسناد بشري لتحويل لاحق",
    }),
  );
  assert.equal(
    (
      await adv(id, "campaign.attribute:" + campaignId, {
        conversionId: conversion,
        evidence: "إعادة محاولة بمفتاح مختلف",
      })
    ).status,
    409,
  );
  const jobId = randomUUID();
  ok(
    await call("schedules/create", "POST", {
      id: jobId,
      orderId: id,
      intervalMinutes: 1440,
      nextAt: new Date(Date.now() - 60000).toISOString(),
      timezone: "Asia/Aden",
    }),
  );
  assert.equal(await runScheduled(), 1);
  assert.equal(await runScheduled(), 0);
  const schedules = await call("schedules");
  assert.equal(schedules.body.runs.length, 1);
  assert.equal(schedules.body.runs[0].outbox.state, "pending");
  const viewer = await call("login", "POST", {
    username: "viewer",
    password: "asoom-preview-2026",
  });
  const viewerCred = {
    cookie: viewer.cookie!.split(";")[0],
    csrf: viewer.body.csrf,
  };
  assert.equal(
    (await call("advanced?orderId=" + id, "GET", undefined, viewerCred)).status,
    403,
  );
  assert.equal(
    (await call("schedules", "GET", undefined, viewerCred)).status,
    403,
  );
});
test("customer intake shares the correct WhatsApp number for a saved Yemen local phone", async () => {
  await login();
  const id = randomUUID();
  ok(
    await call("command", "POST", {
      action: "customer",
      operationId: randomUUID(),
      payload: {
        id,
        name: "عميلة اختبار الرابط",
        phone: "777000123",
        city: "",
        tag: "trusted",
      },
    }),
  );
  const invite = await call("intake/admin/invite", "POST", { customerId: id });
  ok(invite);
  const share = await call("intake/admin/share", "POST", {
    path: invite.body.path,
  });
  ok(share);
  const url = new URL(share.body.url);
  assert.equal(url.host, "wa.me");
  assert.equal(url.pathname, "/967777000123");
  assert.match(url.searchParams.get("text") || "", /عميلة اختبار الرابط/);
  assert((url.searchParams.get("text") || "").includes(invite.body.path));
  assert.equal(share.body.deliveryClaimed, false);
});
test("customer intake accepts >100 products, actual image bytes and resumable chunks with private paginated administration", async () => {
  await login();
  const customerId = (await readState()).data.customers[0].id,
    invite = await call("intake/admin/invite", "POST", { customerId });
  ok(invite);
  const whatsapp = await call("intake/admin/share", "POST", {
    path: invite.body.path,
  });
  ok(whatsapp);
  assert.equal(whatsapp.body.deliveryClaimed, false);
  assert.match(whatsapp.body.url, /^https:\/\/wa.me\//);
  const token = invite.body.path.split("#token=")[1],
    ex = await call("intake/customer/exchange", "POST", { token });
  ok(ex);
  const cc = { cookie: ex.cookie!.split(";")[0], csrf: ex.body.csrf };
  assert.equal((await call("workspace", "GET", undefined, cc)).status, 401);
  assert.equal(
    (await call("intake/admin/requests", "GET", undefined, cc)).status,
    401,
  );
  const image = await sharp(randomBytes(800 * 800 * 3), {
    raw: { width: 800, height: 800, channels: 3 },
  })
    .png()
    .toBuffer();
  assert.ok(image.length > 512 * 1024);
  const uploadId = randomUUID(),
    digest = createHash("sha256").update(image).digest("hex"),
    init = { id: uploadId, size: image.length, sha256: digest };
  ok(await call("intake/customer/upload/init", "POST", init, cc));
  const chunk = 512 * 1024;
  ok(
    await call(
      `intake/customer/upload/${uploadId}/chunk/0`,
      "PUT",
      image.subarray(0, chunk),
      cc,
    ),
  );
  ok(
    await call(
      `intake/customer/upload/${uploadId}/chunk/0`,
      "PUT",
      image.subarray(0, chunk),
      cc,
    ),
  );
  assert.equal(
    (
      await call(
        "intake/customer/upload/complete",
        "POST",
        { id: uploadId },
        cc,
      )
    ).status,
    409,
  );
  const resume = await call("intake/customer/upload/init", "POST", init, cc);
  assert.deepEqual(resume.body.received, [0]);
  for (let idx = 1; idx < Math.ceil(image.length / chunk); idx++)
    ok(
      await call(
        `intake/customer/upload/${uploadId}/chunk/${idx}`,
        "PUT",
        image.subarray(idx * chunk, (idx + 1) * chunk),
        cc,
      ),
    );
  ok(
    await call("intake/customer/upload/complete", "POST", { id: uploadId }, cc),
  );
  const both = {
    id: randomUUID(),
    url: "https://example.invalid/item",
    uploadId,
    quantity: 2,
    note: "صورة ورابط في بند واحد",
  };
  ok(await call("intake/customer/item", "POST", both, cc));
  ok(await call("intake/customer/item", "POST", both, cc));
  const edit = {
    ...both,
    expectedRevision: 0,
    size: "M",
    color: "أسود",
    name: "فستان",
    referencePrice: "39.01",
    referenceCurrency: "USD",
    extraction: {
      text: "$39.01\n$53.60",
      confidence: 64,
      at: "2026-11-28T12:00:00Z",
    },
  };
  const editPath = "intake/customer/item/" + both.id;
  ok(await call(editPath, "PUT", edit, cc));
  ok(await call(editPath, "PUT", edit, cc)); // exact lost-response retry
  assert.notEqual(
    (await call(editPath, "PUT", { ...edit, color: "أبيض" }, cc)).status,
    200,
  );
  assert.notEqual(
    (
      await call(
        editPath,
        "PUT",
        { ...edit, expectedRevision: 1 },
        { cookie: "", csrf: "" },
      )
    ).status,
    200,
  );
  const editedPage = await call(
    "intake/customer/request",
    "GET",
    undefined,
    cc,
  );
  const edited = editedPage.body.items.find(
    (item: { id: string }) => item.id === both.id,
  );
  assert.equal(edited.size, "M");
  assert.equal(edited.color, "أسود");
  assert.equal(edited.revision, 1);
  assert.equal(edited.extraction.needsReview, true);

  ok(
    await call(
      "intake/customer/item",
      "POST",
      { id: randomUUID(), uploadId, quantity: 1, note: "صورة فقط" },
      cc,
    ),
  );
  const removable = {
    id: randomUUID(),
    url: "https://example.invalid/removed",
    quantity: 1,
  };
  ok(await call("intake/customer/item", "POST", removable, cc));
  assert.notEqual(
    (
      await call(
        "intake/customer/item/" + removable.id,
        "DELETE",
        { expectedRevision: 5 },
        cc,
      )
    ).status,
    200,
  );
  ok(
    await call(
      "intake/customer/item/" + removable.id,
      "DELETE",
      { expectedRevision: 0 },
      cc,
    ),
  );
  ok(
    await call(
      "intake/customer/item/" + removable.id,
      "DELETE",
      { expectedRevision: 0 },
      cc,
    ),
  );
  for (let i = 0; i < 103; i++)
    ok(
      await call(
        "intake/customer/item",
        "POST",
        {
          id: randomUUID(),
          url: "https://example.invalid/product/" + i,
          quantity: 1,
        },
        cc,
      ),
    );
  let page = await call("intake/customer/request", "GET", undefined, cc);
  ok(page);
  assert.equal(
    page.body.customerName,
    (await readState()).data.customers[0].name,
  );
  assert.equal(page.body.count, 105);
  assert.equal(page.body.items.length, 25);
  assert.doesNotMatch(JSON.stringify(page.body), /supplier|cost|profit/);
  const photo = await call(
    "intake/customer/media/" + uploadId,
    "GET",
    undefined,
    cc,
  );
  ok(photo);
  assert.ok(photo.body.length > 0);
  assert.equal(
    (
      await call("intake/customer/media/" + uploadId, "GET", undefined, {
        cookie: "",
        csrf: "",
      })
    ).status,
    401,
  );
  const original = await call(
    `intake/admin/media/${invite.body.requestId}/${uploadId}/original`,
  );
  ok(original);
  assert.deepEqual(Buffer.from(original.body), image);
  const second = await call("intake/admin/invite", "POST", { customerId });
  const se = await call("intake/customer/exchange", "POST", {
      token: second.body.path.split("#token=")[1],
    }),
    other = { cookie: se.cookie!.split(";")[0], csrf: se.body.csrf };
  assert.equal(
    (await call("intake/customer/media/" + uploadId, "GET", undefined, other))
      .status,
    409,
  );
  ok(await call("intake/customer/submit", "POST", {}, cc));
  assert.notEqual(
    (await call(editPath, "PUT", { ...edit, expectedRevision: 1 }, cc)).status,
    200,
    "submitted product cannot be changed",
  );
  assert.equal(
    (
      await call(
        "intake/customer/item",
        "POST",
        { id: randomUUID(), url: "https://example.invalid/rejected" },
        cc,
      )
    ).status,
    409,
  );
  const admin = await call("intake/admin/request/" + invite.body.requestId);
  ok(admin);
  ok(
    await call("intake/admin/price", "POST", {
      requestId: invite.body.requestId,
      itemId: both.id,
      name: "صورة ورابط — تسعير بشري",
      unitPrice: "25",
      currency: "SAR",
    }),
  );
  const stateBefore = await readState(),
    createdId = randomUUID();
  const conversion = {
    requestId: invite.body.requestId,
    orderId: createdId,
    departmentId: stateBefore.data.departments[0].id,
    currency: "SAR",
  };
  ok(await call("intake/admin/create-order", "POST", conversion));
  ok(await call("intake/admin/create-order", "POST", conversion));
  const converted = (await readState()).data.orders.filter(
    (o) => o.id === createdId,
  );
  assert.equal(converted.length, 1);
  assert.equal(converted[0].total, 50);
  assert.equal(converted[0].customerId, customerId);
  assert.equal((await readState()).flows[createdId].approved, false);
  assert.ok(converted[0].items?.[0].image);
  assert.equal(admin.body.count, 105);
  assert.equal(admin.body.state, "submitted");
  const seen = new Set<string>();
  let cursor = 0;
  do {
    page = await call(
      "intake/admin/request/" + invite.body.requestId + "?cursor=" + cursor,
    );
    for (const item of page.body.items) seen.add(item.id);
    cursor = page.body.nextCursor;
  } while (cursor);
  assert.equal(seen.size, 105);
  ok(
    await call("intake/admin/revoke", "POST", {
      requestId: invite.body.requestId,
    }),
  );
  assert.equal(
    (await call("intake/customer/request", "GET", undefined, cc)).status,
    401,
  );
});

test("Chrome MV3 popup permission gate and real imported-engine endpoint: exact retry is idempotent and changed payload/origin rejected (not installation)", async () => {
  await login();
  const orderId = await createOrder(50),
    pair = await engine(orderId, "purchase", "extension.pair", {
      deviceId: "test-desktop-device",
    });
  ok(pair);
  const grant = pair.body.message.split(": ").at(-1);
  assert.ok(grant);
  const values: Record<
    string,
    {
      value: string;
      checked?: boolean;
      disabled?: boolean;
      textContent?: string;
      addEventListener?: (
        type: string,
        fn: (event: { preventDefault: () => void }) => Promise<void>,
      ) => void;
    }
  > = {};
  let listener:
    ((event: { preventDefault: () => void }) => Promise<void>) | undefined;
  for (const [id, value] of Object.entries({
    server: "https://operations.invalid/",
    grant,
    sku: "FIXTURE-SKU",
    title: "منتج من إضافة الاختبار",
    quantity: "1",
    currency: "SAR",
    price: "2500",
    reference: "SUP-NOT-CONFIRMED",
    consent: "",
    status: "",
    send: "",
    form: "",
  }))
    values[id] = { value };
  values.consent.checked = true;
  values.form.addEventListener = (_type, fn) => {
    listener = fn;
  };
  let allow = false,
    requests = 0;
  const chromeOrigin = "chrome-extension://" + "b".repeat(32);
  let lastInput: Record<string, unknown> | undefined;
  const fetcher = async (url: string, options: RequestInit) => {
    requests++;
    assert.equal(
      url,
      "https://operations.invalid/api/operations/extension/import",
    );
    lastInput = JSON.parse(String(options.body));
    return operationsHttp(
      new Request("http://operations.invalid/api/operations/extension/import", {
        ...options,
        headers: { ...options.headers, Origin: chromeOrigin },
      }),
      ["extension", "import"],
    );
  };
  runInNewContext(readFileSync("extension/asoom-purchase/popup.js", "utf8"), {
    document: { getElementById: (id: string) => values[id] },
    URL,
    Error,
    Number,
    chrome: { permissions: { request: async () => allow } },
    fetch: fetcher,
  });
  assert.ok(listener);
  await listener!({ preventDefault() {} });
  assert.equal(requests, 0);
  assert.match(values.status.textContent!, /لم تمنحي/);
  allow = true;
  await listener!({ preventDefault() {} });
  assert.equal(requests, 1);
  assert.match(values.status.textContent!, /حُفظ/);
  assert.equal(values.grant.value, "");
  const repeat = await operationsHttp(
    new Request("http://operations.invalid/api/operations/extension/import", {
      method: "POST",
      headers: { Origin: chromeOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(lastInput),
    }),
    ["extension", "import"],
  );
  assert.equal(repeat.status, 200);
  const changed = await operationsHttp(
    new Request("http://operations.invalid/api/operations/extension/import", {
      method: "POST",
      headers: { Origin: chromeOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...lastInput,
        payload: { ...(lastInput!.payload as object), quantity: 2 },
      }),
    }),
    ["extension", "import"],
  );
  assert.equal(changed.status, 403);
  const otherOrigin = await operationsHttp(
    new Request("http://operations.invalid/api/operations/extension/import", {
      method: "POST",
      headers: {
        Origin: "chrome-extension://" + "c".repeat(32),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(lastInput),
    }),
    ["extension", "import"],
  );
  assert.equal(otherOrigin.status, 403);
  const flow = (await readState()).flows[orderId];
  assert.equal(flow.list.items.length, 1);
  assert.match(flow.list.items[0].note!, /SUP-NOT-CONFIRMED/);
  assert.equal(flow.reservations.length, 0);
  assert.equal(flow.approved, false);
});

test("portable backup restores a new database with immutable IDs, byte-exact image and no sessions/grants; existing output is refused", async () => {
  await login();
  const exported = await call("recovery/export", "POST", {});
  ok(exported);
  assert.equal(verifyBackup(exported.body).valid, true);
  const payload = JSON.parse(exported.body.payload);
  assert.equal(
    payload.sections.some(
      (s: { name: string }) =>
        s.name.includes("sessions") || s.name.includes("invites"),
    ),
    false,
  );
  const state = payload.sections.find(
    (s: { name: string }) => s.name === "workspace",
  ).rows[0].body;
  assert.deepEqual(state.grants, []);
  assert.deepEqual(state.customerLinks, []);
  assert.doesNotMatch(exported.body.payload, /#token=/);
  const directory = mkdtempSync(join(tmpdir(), "asoom-portable-test-")),
    file = join(directory, "backup.json"),
    output = "backups/restored-test-" + randomUUID();
  mkdirSync("backups", { recursive: true });
  writeFileSync(file, JSON.stringify(exported.body));
  try {
    const log = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/restore-isolated-workspace.mjs",
        "--input",
        file,
        "--output",
        output,
      ],
      { encoding: "utf8" },
    );
    assert.match(log, /RESTORE_VERIFIED_NEW_ISOLATED_DATABASE/);
    const { PGlite } = await import("@electric-sql/pglite");
    const restored = new PGlite(output);
    try {
      const row = await restored.query<{ body: typeof state }>(
        "select body from workspace where id=1",
      );
      assert.deepEqual(row.rows[0].body, state);
      assert.equal(
        (
          await restored.query<{ n: number }>(
            "select count(*)::int as n from intake_items",
          )
        ).rows[0].n,
        105,
      );
      assert.equal(
        (
          await restored.query<{ n: number }>(
            "select count(*)::int as n from sessions",
          )
        ).rows[0].n,
        0,
      );
      const original = (await operationsDb()).query<{ original: Uint8Array }>(
          "select original from intake_uploads where ready=true limit 1",
        ),
        copy = await restored.query<{ original: Uint8Array }>(
          "select original from intake_uploads where ready=true limit 1",
        );
      assert.deepEqual(
        copy.rows[0].original,
        (await original).rows[0].original,
      );
    } finally {
      await restored.close();
    }
    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [
            "--import",
            "tsx",
            "scripts/restore-isolated-workspace.mjs",
            "--input",
            file,
            "--output",
            output,
          ],
          { stdio: "pipe" },
        ),
      /Command failed/,
    );
  } finally {
    rmSync(output, { recursive: true, force: true });
    rmSync(directory, { recursive: true, force: true });
  }
  const viewer = await call("login", "POST", {
    username: "viewer",
    password: "asoom-preview-2026",
  });
  assert.equal(
    (
      await call(
        "recovery/export",
        "POST",
        {},
        { cookie: viewer.cookie!.split(";")[0], csrf: viewer.body.csrf },
      )
    ).status,
    403,
  );
});

test("large per-product quantities convert progressively within original order bounds, preserving size/color metadata", async () => {
  await login();
  const state = await readState(),
    customerId = state.data.customers[0].id;
  const invite = await call("intake/admin/invite", "POST", { customerId });
  ok(invite);
  const ex = await call("intake/customer/exchange", "POST", {
    token: invite.body.path.split("#token=")[1],
  });
  ok(ex);
  const cc = { cookie: ex.cookie!.split(";")[0], csrf: ex.body.csrf },
    itemId = randomUUID();
  ok(
    await call(
      "intake/customer/item",
      "POST",
      {
        id: itemId,
        url: "https://ar.shein.com/Dress-p-123456.html",
        quantity: 20001,
        note: "",
        size: "M",
        color: "أسود",
      },
      cc,
    ),
  );
  ok(await call("intake/customer/submit", "POST", {}, cc));
  ok(
    await call("intake/admin/price", "POST", {
      requestId: invite.body.requestId,
      itemId,
      name: "large fixture",
      unitPrice: "1",
      currency: "SAR",
    }),
  );
  const created: string[] = [];
  for (const expected of [10000, 10000, 1]) {
    const orderId = randomUUID(),
      input = {
        requestId: invite.body.requestId,
        orderId,
        currency: "SAR",
        departmentId: state.data.departments[0].id,
      };
    ok(await call("intake/admin/create-order", "POST", input));
    ok(await call("intake/admin/create-order", "POST", input));
    created.push(orderId);
    const current = await readState(),
      o = current.data.orders.find((o) => o.id === orderId)!;
    assert.equal(o.quantity, expected);
    assert.match(o.items![0].details, /المقاس: M.*اللون: أسود/);
    const flow = current.flows[orderId];
    assert.equal(flow.products?.[flow.lines[0].lineId].size, "M");
  }
  const page = await call("intake/admin/request/" + invite.body.requestId);
  assert.equal(page.body.items[0].processedQuantity, 20001);
  const result = await call("purchase-overview");
  ok(result);
  assert.ok(
    result.body.groups.some((g: { owners: { orderId: string }[] }) =>
      g.owners.some((o) => created.includes(o.orderId)),
    ),
  );
});
