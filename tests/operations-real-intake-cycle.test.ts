// One durable, isolated actual-engine cycle with real screenshot OCR. No production sessions/data/network.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createWorker } from "tesseract.js";
import { operationsHttp } from "../src/lib/operations/http";
import { operationsDb, readState } from "../src/lib/operations/store";
import { parseProductText } from "../src/lib/intake/product";
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-real-ocr-cycle-"),
);
after(async () => {
  await (await operationsDb()).close();
});
type Credentials = { cookie: string; csrf: string };
let admin: Credentials = { cookie: "", csrf: "" };
async function call(
  path: string,
  method = "GET",
  input?: unknown,
  cred = admin,
) {
  const raw = input instanceof Uint8Array;
  const r = await operationsHttp(
    new Request("http://journey.invalid/api/operations/" + path, {
      method,
      headers: {
        Host: "journey.invalid",
        Origin: "http://journey.invalid",
        Cookie: cred.cookie,
        "X-ASOOM-CSRF": cred.csrf,
        "Content-Type": raw ? "application/octet-stream" : "application/json",
      },
      ...(input === undefined
        ? {}
        : { body: raw ? new Uint8Array(input) : JSON.stringify(input) }),
    }),
    path.split("?")[0].split("/"),
  );
  const json = r.headers.get("content-type")?.includes("json");
  const body = json ? await r.json() : new Uint8Array(await r.arrayBuffer());
  return { status: r.status, body, cookie: r.headers.get("set-cookie") };
}
function ok<T extends { status: number; body: unknown }>(r: T): T {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r;
}
async function execute(
  orderId: string,
  section: string,
  actionId: string,
  values: Record<string, string> = {},
) {
  const panel = ok(
    await call("panel?" + new URLSearchParams({ orderId, section })),
  ).body;
  const action = panel.actions.find((a: { id: string }) => a.id === actionId);
  assert.ok(action, `Action ${actionId} exists`);
  assert.ok(!action.disabledReason, action.disabledReason);
  return ok(
    await call("execute", "POST", {
      orderId,
      section,
      actionId,
      revision: panel.revision,
      operationId: randomUUID(),
      values,
    }),
  ).body;
}
test(
  "real screenshot -> private intake -> reviewed product/invoice discounts -> partial collections -> exact purchase -> tracking/partial delivery/net return/advisor",
  { timeout: 90000 },
  async () => {
    const login = ok(
      await call("login", "POST", {
        username: "preview",
        password: "asoom-preview-2026",
      }),
    );
    admin = { cookie: login.cookie!.split(";")[0], csrf: login.body.csrf };
    const customerId = randomUUID();
    ok(
      await call("command", "POST", {
        operationId: randomUUID(),
        action: "customer",
        payload: {
          id: customerId,
          name: "عميلة دورة OCR اصطناعية",
          phone: "967700000001",
          city: "اختبار معزول",
          tag: "trusted",
        },
      }),
    );
    const single = ok(
      await call("intake/admin/invite", "POST", { customerId }),
    ).body;
    const guest = ok(
      await call("intake/customer/exchange", "POST", {
        token: single.path.split("#token=")[1],
      }),
    );
    const singleCred = {
      cookie: guest.cookie!.split(";")[0],
      csrf: guest.body.csrf,
    };
    const only = {
      cartUrl: "https://onelink.shein.com/64/basket1?shc=2_demoOnly",
      id: randomUUID(),
    };
    ok(await call("intake/customer/item", "POST", only, singleCred));
    assert.notEqual(
      (
        await call(
          "intake/customer/item",
          "POST",
          { ...only, id: randomUUID() },
          singleCred,
        )
      ).status,
      200,
    );
    ok(await call("intake/customer/submit", "POST", {}, singleCred));
    const ids = { requestId: single.requestId, itemId: only.id };
    assert.notEqual(
      (
        await call("intake/admin/price", "POST", {
          ...ids,
          name: "unreviewed",
          unitPrice: "10",
          currency: "SAR",
        })
      ).status,
      200,
    );
    const line = { name: "فستان", size: "M", color: "أحمر", quantity: 2 };
    assert.notEqual(
      (
        await call("intake/admin/basket-review", "POST", {
          ...ids,
          lines: [line, line],
        })
      ).status,
      200,
    );
    ok(
      await call("intake/admin/basket-review", "POST", {
        ...ids,
        lines: [line, { ...line, size: "L", quantity: 1 }],
      }),
    );
    const items = ok(await call("intake/admin/request/" + single.requestId))
      .body.items;
    assert.equal(items.length, 2);
    assert.equal(items[0].quantity, 2);
    assert.equal(items[1].size, "L");
    const invite = ok(
      await call("intake/admin/invite", "POST", { customerId }),
    );
    const exchange = ok(
      await call("intake/customer/exchange", "POST", {
        token: invite.body.path.split("#token=")[1],
      }),
    );
    const cc = {
      cookie: exchange.cookie!.split(";")[0],
      csrf: exchange.body.csrf,
    };
    const amount = { referencePrice: "100", referenceCurrency: "SAR" };
    assert.deepEqual(
      ok(await call("intake/customer/quote", "POST", amount, cc)).body,
      { quote: null },
    );
    const { starterPolicy } = await import("../src/lib/intake/smart-pricing");
    ok(
      await call("intelligence/settings", "POST", {
        scope: "customer:" + customerId,
        policy: starterPolicy,
        version: 0,
        operationId: randomUUID(),
      }),
    );
    assert.deepEqual(
      ok(await call("intake/customer/quote", "POST", amount, cc)).body,
      { quote: { unitPrice: "120.00", currency: "SAR" } },
    );
    assert.notEqual(
      (
        await call("intake/customer/quote", "POST", amount, {
          ...cc,
          csrf: "bad",
        })
      ).status,
      200,
    );
    execFileSync(process.execPath, ["scripts/prepare-ocr-assets.mjs"]);
    const worker = await createWorker(["eng", "ara"], 1, {
      langPath: resolve("public/ocr-assets"),
      cachePath: resolve(".cache"),
    });
    let extraction: ReturnType<typeof parseProductText>;
    try {
      const { data } = await worker.recognize(
        "tests/fixtures/ocr/shein-real-cart-product.png",
      );
      extraction = parseProductText(data.text, data.confidence);
    } finally {
      await worker.terminate();
    }
    assert.equal(extraction.size, "22(3XL)");
    assert.equal(
      extraction.referencePrice,
      "",
      "crossed-out price is ambiguous, not invented",
    );
    const image = readFileSync(
        "tests/fixtures/ocr/shein-real-cart-product.png",
      ),
      itemId = randomUUID();
    const init = ok(
      await call(
        "intake/customer/upload/init",
        "POST",
        {
          id: itemId,
          size: image.length,
          sha256: createHash("sha256").update(image).digest("hex"),
        },
        cc,
      ),
    ).body;
    for (let n = 0; n < Math.ceil(image.length / init.chunkSize); n++)
      ok(
        await call(
          `intake/customer/upload/${itemId}/chunk/${n}`,
          "PUT",
          image.subarray(n * init.chunkSize, (n + 1) * init.chunkSize),
          cc,
        ),
      );
    ok(
      await call("intake/customer/upload/complete", "POST", { id: itemId }, cc),
    );
    ok(
      await call(
        "intake/customer/item",
        "POST",
        {
          ...extraction,
          id: itemId,
          uploadId: itemId,
          name: "",
          cartUrl: "https://onelink.shein.com/64/test12?shc=2_testCart",
          url: "https://ar.shein.com/Dress-p-123456.html",
          quantity: 2,
          note: "مرجع GBP في الصورة؛ سعر البيع SAR أدناه اختيار إداري اصطناعي، ليس تحويلًا آليًا",
        },
        cc,
      ),
    );
    ok(await call("intake/customer/submit", "POST", {}, cc));
    const review = {
      requestId: invite.body.requestId,
      itemId,
      lines: [
        {
          name: "وشاح",
          size: extraction.size,
          color: extraction.color,
          quantity: 2,
        },
      ],
    };
    ok(await call("intake/admin/basket-review", "POST", review));
    assert.notEqual(
      (await call("intake/admin/basket-review", "POST", review)).status,
      200,
    );
    ok(
      await call("intake/admin/price", "POST", {
        requestId: invite.body.requestId,
        itemId,
        name: extraction.name,
        unitPrice: "25",
        currency: "SAR",
      }),
    );
    const state = await readState(),
      orderId = randomUUID();
    ok(
      await call("intake/admin/create-order", "POST", {
        requestId: invite.body.requestId,
        orderId,
        currency: "SAR",
        departmentId: state.data.departments[0].id,
      }),
    );
    let flow = (await readState()).flows[orderId];
    const lineId = flow.lines[0].lineId;
    assert.equal(flow.products?.[lineId].color, "Black");
    assert.equal(flow.approved, false);
    await execute(orderId, "pricing", "invoice.line:" + lineId, {
      feeClass: "product",
      discountKind: "amount",
      discountValue: "5",
    });
    await execute(orderId, "pricing", "invoice.price", {
      discountKind: "percent",
      discountValue: "10",
    });
    await execute(orderId, "invoices", "invoice.approve", {
      reason: "مراجعة اصطناعية خصم المنتج أولاً ثم الفاتورة",
    });
    flow = (await readState()).flows[orderId];
    assert.equal(flow.price.netTotal.minor, "4050");
    assert.equal(flow.document?.order.total, 40.5);
    const link = await execute(orderId, "invoices", "portal.link");
    const token = link.message.split("#token=")[1];
    assert.ok(token);
    const registered = ok(
      await call("intake/customer/request", "GET", undefined, cc),
    ).body;
    assert.equal(registered.orders[0].id, orderId);
    assert.equal(registered.orders[0].approved, true);
    assert.notEqual(
      (
        await call(
          "intake/customer/open-order",
          "POST",
          { orderId: randomUUID() },
          cc,
        )
      ).status,
      200,
      "cannot open another order by guessing an ID",
    );
    const customerSession = ok(
      await call("intake/customer/open-order", "POST", { orderId }, cc),
    );
    const oc = { cookie: customerSession.cookie!.split(";")[0], csrf: "" };
    const opened = ok(await call("customer/request", "GET", undefined, oc));
    oc.csrf = opened.body.csrf;
    assert.equal(opened.body.lines[0].size, "22(3XL)");
    assert.equal(opened.body.wallet, "0.00 SAR");
    const photo = ok(
      await call("customer/product-image/0", "GET", undefined, oc),
    );
    assert.ok(photo.body instanceof Uint8Array && photo.body.length > 0);
    assert.equal(
      (await call("customer/product-image/1", "GET", undefined, oc)).status,
      404,
    );
    const listed = ok(
      await call("intake/admin/requests?customerId=" + customerId),
    ).body;
    assert.ok(listed.requests.length);
    assert.ok(
      listed.requests.every(
        (r: { customer_id: string }) => r.customer_id === customerId,
      ),
    );
    const imageId = randomUUID();
    const proofBytes = readFileSync(
      "tests/fixtures/ocr/shein-real-cart-product.png",
    ); // transport test only, NOT a genuine bank proof
    ok(await call("customer/proof-image/" + imageId, "POST", proofBytes, oc));
    const afterUpload = await readState();
    assert.equal(
      afterUpload.data.payments.length,
      0,
      "uploading proof bytes never records a payment",
    );
    const uploadRevision = afterUpload.revision;
    ok(await call("customer/proof-image/" + imageId, "POST", proofBytes, oc));
    assert.equal(
      (await readState()).revision,
      uploadRevision,
      "exact upload retry does not duplicate record",
    );
    assert.notEqual(
      (
        await call(
          "customer/proof-image/" + randomUUID(),
          "POST",
          new Uint8Array([1, 2, 3, 4]),
          oc,
        )
      ).status,
      200,
      "arbitrary bytes are not proof images",
    );
    const staffImage = ok(await call(`proof-media/${orderId}/${imageId}`));
    assert.ok(
      staffImage.body instanceof Uint8Array && staffImage.body.length > 0,
    );
    assert.notEqual(
      (await call(`proof-media/${orderId}/${imageId}`, "GET", undefined, oc))
        .status,
      200,
      "customer cookie does not grant staff media access",
    );
    assert.notEqual(
      (
        await call(
          "customer/proof",
          "POST",
          {
            provider: "synthetic",
            account: "synthetic",
            reference: "unowned",
            amount: "1",
            operationId: randomUUID(),
            proofImageId: randomUUID(),
          },
          oc,
        )
      ).status,
      200,
      "cannot attach an unowned image identifier",
    );
    for (const [index, amount] of ["20", "20.50"].entries()) {
      const reference = "OCR-CYCLE-" + index;
      ok(
        await call(
          "customer/proof",
          "POST",
          {
            provider: "مزود اصطناعي",
            account: "حساب اصطناعي",
            reference,
            amount,
            operationId: randomUUID(),
            ...(index === 0 ? { proofImageId: imageId } : {}),
          },
          oc,
        ),
      );
      const current = await readState();
      assert.equal(
        current.data.payments.filter((p) => p.orderId === orderId).length,
        index,
        "a proof is not a confirmed payment",
      );
      if (index === 0) {
        const panel = ok(
          await call(
            "panel?" + new URLSearchParams({ orderId, section: "transfers" }),
          ),
        ).body;
        assert.equal(panel.records[0].evidenceId, imageId);
        const v = ok(await call("customer/request", "GET", undefined, oc)).body;
        assert.equal(
          v.transfers[0].imageUrl,
          "/api/operations/customer/proof-image/" + imageId,
        );
      }
      const transfer = current.flows[orderId].transfers.find(
        (t) => t.reference === reference,
      )!;
      assert.deepEqual(
        ok(await call("purchase-overview")).body.sharedBaskets,
        [],
      );
      await execute(orderId, "transfers", "transfer.approve:" + transfer.id);
    }
    const overview = ok(await call("purchase-overview")).body;
    assert.equal(overview.sharedBaskets[0].count, 2);
    const basket = overview.sharedBaskets[0];
    assert.equal(basket.url, undefined);
    const action = (action: string, version: number) =>
      call("purchase-basket", "POST", {
        action,
        id: basket.id,
        signature: basket.signature,
        version,
        operationId: randomUUID(),
      });
    const race = await Promise.all([action("open", 0), action("open", 0)]);
    assert.equal(race.filter((r) => r.status === 200).length, 1);
    assert.equal(
      race.find((r) => r.status === 200)?.body.url,
      "https://onelink.shein.com/64/test12?shc=2_testCart",
    );
    assert.equal(
      ok(await call("purchase-overview")).body.sharedBaskets[0].status,
      "held",
    );
    ok(await action("release", 1));
    assert.notEqual((await action("open", 0)).status, 200);
    ok(await action("open", 2));
    ok(await action("confirm", 3));
    assert.equal(
      ok(await call("purchase-overview")).body.sharedBaskets[0].status,
      "added",
    );
    assert.notEqual((await action("open", 4)).status, 200);
    const group = overview.groups.find((g: { owners: { orderId: string }[] }) =>
      g.owners.some((o) => o.orderId === orderId),
    );
    assert.ok(group);
    assert.equal(group.owners[0].eligible, true);
    assert.equal(group.size, "22(3XL)");
    await execute(orderId, "purchase", "purchase.reserve", {
      lineId,
      quantity: "2",
    });
    flow = (await readState()).flows[orderId];
    const reservation = flow.reservations[0];
    await execute(orderId, "purchase", "purchase.confirm:" + reservation.id, {
      quantity: "2",
      reference: "SYNTHETIC-SUPPLIER-ORDER",
    });
    await execute(orderId, "shipping", "parcel.create:" + reservation.id, {
      quantity: "2",
    });
    flow = (await readState()).flows[orderId];
    const parcel = flow.parcels[0];
    await execute(orderId, "shipping", "parcel.track:" + parcel.id, {
      carrier: "مندوب اصطناعي",
      tracking: "SYNTHETIC-TRACK-1",
    });
    await execute(orderId, "shipping", "parcel.pack:" + parcel.id);
    await execute(orderId, "shipping", "parcel.deliver:" + parcel.id, {
      quantity: "1",
      damaged: "0",
      missing: "0",
    });
    let view = ok(await call("customer/request", "GET", undefined, oc)).body;
    assert.equal(view.parcels[0].delivered, 1);
    assert.equal(view.parcels[0].tracking, "SYNTHETIC-TRACK-1");
    assert.doesNotMatch(JSON.stringify(view), /supplier|coupon|cost|profit/i);
    await execute(orderId, "returns", "return.request", {
      lineId,
      quantity: "1",
      reason: "طلب إرجاع اصطناعي بعد تسليم قطعة",
    });
    flow = (await readState()).flows[orderId];
    const returned = flow.returns[0];
    assert.equal(
      returned.amountMinor,
      "2025",
      "refund uses allocated net price, not gross 2500",
    );
    await execute(orderId, "returns", "return.approve:" + returned.id);
    await execute(orderId, "returns", "return.settle:" + returned.id, {
      reference: "SYNTHETIC-REFUND-RECEIPT",
    });
    await execute(orderId, "shipping", "parcel.deliver:" + parcel.id, {
      quantity: "1",
      damaged: "0",
      missing: "0",
    });
    const advisor = ok(
      await call(
        "panel?" + new URLSearchParams({ orderId, section: "advisor" }),
      ),
    ).body;
    assert.deepEqual(advisor.actions, []);
    const facts = ok(await call("advanced?orderId=" + orderId)).body.facts;
    assert.equal(facts.profit, null, "supplier cost remains unknown, not zero");
    view = ok(await call("customer/request", "GET", undefined, oc)).body;
    assert.equal(view.status, "completed");
    assert.equal(view.returns[0].state, "settled");
    assert.equal(view.payments.length, 2);
    assert.equal(
      (await readState()).flows[orderId].price.netTotal.minor,
      "4050",
      "approved invoice unchanged through fulfilment/refund",
    );
    const renewed = ok(
      await call("intake/admin/invite", "POST", {
        customerId,
        requestId: invite.body.requestId,
      }),
    );
    const replaced = ok(
      await call("intake/admin/invite", "POST", {
        customerId,
        requestId: invite.body.requestId,
      }),
    );
    assert.equal(
      (
        await call("intake/customer/exchange", "POST", {
          token: renewed.body.path.split("#token=")[1],
        })
      ).status,
      401,
      "renewal invalidates unconsumed older link",
    );
    const follow = ok(
      await call("intake/customer/exchange", "POST", {
        token: replaced.body.path.split("#token=")[1],
      }),
    );
    const followCredentials = {
      cookie: follow.cookie!.split(";")[0],
      csrf: follow.body.csrf,
    };
    const followPage = ok(
      await call(
        "intake/customer/request",
        "GET",
        undefined,
        followCredentials,
      ),
    );
    assert.equal(followPage.body.state, "submitted");
    assert.ok(!JSON.stringify(followPage.body).includes("costMinor"));
    assert.equal(
      (
        await call(
          "intake/customer/item",
          "POST",
          {
            id: randomUUID(),
            name: "cannot add after submission",
            quantity: 1,
          },
          followCredentials,
        )
      ).status,
      409,
    );
    assert.equal(
      (await call("intake/customer/submit", "POST", {}, followCredentials))
        .status,
      409,
    );
    const followedOrder = ok(
      await call(
        "intake/customer/open-order",
        "POST",
        { orderId },
        followCredentials,
      ),
    );
    assert.ok(
      followedOrder.cookie,
      "submitted renewed link opens only its approved invoice",
    );
    ok(
      await call("intake/admin/revoke", "POST", {
        requestId: invite.body.requestId,
      }),
    );
    assert.equal(
      (await call("customer/request", "GET", undefined, oc)).status,
      401,
      "revoke invalidates derived order sessions",
    );
    assert.equal(
      (await call("customer/exchange", "POST", { token })).status,
      401,
      "revoke invalidates unused order links too",
    );
  },
);
