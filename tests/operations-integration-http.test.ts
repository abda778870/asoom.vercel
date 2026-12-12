import test, { after } from "node:test";
import { operationsDb } from "../src/lib/operations/store";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { operationsHttp } from "../src/lib/operations/http";
import type { OperationPanel } from "../src/lib/operations-ui";
import type { AppData } from "../src/lib/domain";

process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-integration-"),
);
after(async () => {
  await (await operationsDb()).close();
});
let cookie = "",
  csrf = "";
async function call(
  path: string,
  method = "GET",
  body?: unknown,
  credentials = { cookie, csrf },
) {
  const response = await operationsHttp(
    new Request("http://operations.invalid/api/operations/" + path, {
      method,
      headers: {
        Host: "operations.invalid",
        Origin: "http://operations.invalid",
        Cookie: credentials.cookie,
        "Content-Type": "application/json",
        "X-ASOOM-CSRF": credentials.csrf,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    path.split("?")[0].split("/"),
  );
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get("set-cookie"),
  };
}
async function panel(
  orderId: string,
  section: string,
): Promise<OperationPanel> {
  const result = await call(
    "panel?" + new URLSearchParams({ orderId, section }),
  );
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
}
async function execute(
  orderId: string,
  section: string,
  actionId: string,
  values: Record<string, string> = {},
  key = randomUUID(),
  revision?: string,
) {
  const p = await panel(orderId, section);
  return call("execute", "POST", {
    orderId,
    section,
    actionId,
    values,
    operationId: key,
    revision: revision || p.revision,
  });
}
test("imported engines + durable transactional HTTP: invoice, transfer, purchase, delivery, return, permissions and pairing", async () => {
  const noSession = await call("workspace");
  assert.equal(noSession.status, 401);
  const login = await call("login", "POST", {
    username: "preview",
    password: "asoom-preview-2026",
  });
  assert.equal(login.status, 200);
  assert.ok(login.cookie?.includes("HttpOnly"));
  cookie = login.cookie!.split(";")[0];
  csrf = login.body.csrf;
  // Multipart media is private server storage, never a public uploads directory.
  const mediaRequest = async (
    bytes: Uint8Array,
    credentials = { cookie, csrf },
  ) => {
    const form = new FormData();
    form.set(
      "file",
      new File([new Uint8Array(bytes)], "private.jpg", { type: "image/jpeg" }),
    );
    return operationsHttp(
      new Request("http://operations.invalid/api/operations/media", {
        method: "POST",
        headers: {
          Origin: "http://operations.invalid",
          Cookie: credentials.cookie,
          "X-ASOOM-CSRF": credentials.csrf,
        },
        body: form,
      }),
      ["media"],
    );
  };
  const jpeg = new Uint8Array([255, 216, 255, 224, 0, 2, 255, 217]);
  assert.equal(
    (await mediaRequest(jpeg, { cookie: "", csrf: "" })).status,
    401,
  );
  assert.equal(
    (await mediaRequest(jpeg, { cookie, csrf: "forged" })).status,
    403,
  );
  assert.notEqual(
    (
      await mediaRequest(
        new TextEncoder().encode("<script>not a JPEG</script>"),
      )
    ).status,
    200,
  );
  const uploaded = await mediaRequest(jpeg);
  assert.equal(uploaded.status, 200);
  const savedMedia = await uploaded.json();
  assert.equal(savedMedia.confirmed, true);
  const mediaPath = "media/" + savedMedia.path;
  const retrieved = await operationsHttp(
    new Request("http://operations.invalid/api/operations/" + mediaPath, {
      headers: { Cookie: cookie },
    }),
    mediaPath.split("/"),
  );
  assert.equal(retrieved.status, 200);
  assert.equal(retrieved.headers.get("content-type"), "image/jpeg");
  assert.match(retrieved.headers.get("cache-control")!, /private/);
  assert.deepEqual(new Uint8Array(await retrieved.arrayBuffer()), jpeg);
  assert.equal(
    (await call(mediaPath, "GET", undefined, { cookie: "", csrf: "" })).status,
    401,
  );
  const mediaViewer = await call("login", "POST", {
    username: "viewer",
    password: "asoom-preview-2026",
  });
  const viewerMediaCredentials = {
    cookie: mediaViewer.cookie!.split(";")[0],
    csrf: mediaViewer.body.csrf,
  };
  assert.equal(
    (await call(mediaPath, "GET", undefined, viewerMediaCredentials)).status,
    403,
    "Unattached private media cannot be read by another staff actor",
  );
  assert.equal((await mediaRequest(jpeg, viewerMediaCredentials)).status, 403);
  const workspace = await call("workspace");
  const data = workspace.body.data as AppData;
  const id = randomUUID();
  const payload = {
    id,
    customerId: data.customers[0].id,
    departmentId: data.departments[0].id,
    pricingMode: "per_item",
    items: [
      { name: "حقيبة اختبار", details: "M", quantity: 2, unitPrice: 100 },
    ],
    total: 200,
    cost: null,
    currency: "SAR",
    initialPaid: 0,
    paymentMethod: "delivery",
    status: "pending",
  };
  const create = await call("command", "POST", {
    action: "order",
    payload,
    operationId: randomUUID(),
  });
  assert.equal(create.status, 200, JSON.stringify(create.body));
  const p = await panel(id, "pricing");
  const lineId = p.records[0].id;
  assert.equal(
    (await execute(id, "pricing", "invoice.price", { basisPoints: "1000" }))
      .status,
    200,
  );
  assert.equal(
    (
      await execute(id, "invoices", "invoice.approve", {
        reason: "اعتماد اختبار التكامل",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await execute(id, "purchase", "purchase.reserve", {
        lineId,
        quantity: "2",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await execute(id, "transfers", "transfer.submit", {
        provider: "fixture-provider",
        account: "local",
        reference: "REF-001",
        amount: "180",
      })
    ).status,
    200,
  );
  assert.equal(
    (await call("workspace")).body.data.payments.length,
    0,
    "proof is not a receipt",
  );
  assert.equal(
    (
      await execute(id, "transfers", "transfer.submit", {
        provider: "fixture-provider",
        account: "local",
        reference: "REF-001",
        amount: "180",
      })
    ).status,
    409,
  );
  const transfer = (await panel(id, "transfers")).records[0].id;
  const oldPanel = await panel(id, "transfers");
  const command = {
    orderId: id,
    section: "transfers",
    actionId: "transfer.approve:" + transfer,
    values: {},
    operationId: randomUUID(),
    revision: oldPanel.revision,
  };
  const approval = await call("execute", "POST", command);
  assert.equal(approval.status, 200, JSON.stringify(approval.body));
  assert.equal((await call("execute", "POST", command)).status, 200);
  assert.equal((await call("workspace")).body.data.payments.length, 1);
  assert.equal(
    (
      await execute(id, "purchase", "purchase.reserve", {
        lineId,
        quantity: "2",
      })
    ).status,
    200,
  );
  const reservation = (await panel(id, "purchase")).records[0].id;
  assert.equal(
    (
      await execute(id, "purchase", "purchase.confirm:" + reservation, {
        quantity: "2",
        reference: "SUPPLIER-MANUAL-001",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await execute(id, "shipping", "parcel.create:" + reservation, {
        quantity: "3",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await execute(id, "shipping", "parcel.create:" + reservation, {
        quantity: "2",
      })
    ).status,
    200,
  );
  const parcel = (await panel(id, "shipping")).records[0].id;
  assert.equal(
    (
      await execute(id, "shipping", "parcel.deliver:" + parcel, {
        quantity: "1",
        damaged: "0",
        missing: "0",
      })
    ).status,
    403,
  );
  assert.equal(
    (await execute(id, "shipping", "parcel.pack:" + parcel)).status,
    200,
  );
  assert.equal(
    (
      await execute(id, "shipping", "parcel.deliver:" + parcel, {
        quantity: "1",
        damaged: "0",
        missing: "0",
      })
    ).status,
    200,
  );
  const partial = await call("workspace");
  assert.equal(partial.body.data.orders[0].status, "shipping");
  assert.equal(
    (
      await execute(id, "shipping", "parcel.deliver:" + parcel, {
        quantity: "1",
        damaged: "0",
        missing: "0",
      })
    ).status,
    200,
  );
  assert.equal(
    (await call("workspace")).body.data.orders[0].status,
    "completed",
  );
  const advisor = await panel(id, "advisor");
  assert.match(advisor.facts[0].value, /180/);
  assert.equal(advisor.actions.length, 0);
  assert.match(JSON.stringify(advisor), /تكلفة مجهولة|غير مكتمل/);
  assert.equal(
    (
      await execute(id, "returns", "return.request", {
        lineId,
        quantity: "1",
        reason: "إرجاع جزء مسلم للاختبار",
      })
    ).status,
    200,
  );
  const ret = (await panel(id, "returns")).records[0];
  assert.match(ret.detail, /90/);
  assert.equal(
    (await execute(id, "returns", "return.approve:" + ret.id)).status,
    200,
  );
  assert.equal(
    (
      await execute(id, "returns", "return.settle:" + ret.id, {
        reference: "REFUND-001",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await execute(id, "returns", "return.request", {
        lineId,
        quantity: "2",
        reason: "محاولة تجاوز",
      })
    ).status,
    409,
  );
  const viewer = await call("login", "POST", {
    username: "viewer",
    password: "asoom-preview-2026",
  });
  const readCredentials = {
    cookie: viewer.cookie!.split(";")[0],
    csrf: viewer.body.csrf,
  };
  const readOnly = await call(
    "panel?" + new URLSearchParams({ orderId: id, section: "purchase" }),
    "GET",
    undefined,
    readCredentials,
  );
  assert.equal(readOnly.status, 200);
  assert.equal(readOnly.body.actions.length, 0);
  const denied = await call(
    "execute",
    "POST",
    {
      orderId: id,
      section: "purchase",
      actionId: "purchase.reserve",
      values: { lineId, quantity: "1" },
      operationId: randomUUID(),
      revision: readOnly.body.revision,
    },
    readCredentials,
  );
  assert.equal(denied.status, 403);
  const pair = await execute(id, "purchase", "extension.pair", {
    deviceId: "browser-fixture",
  });
  assert.equal(pair.status, 200);
  const token = pair.body.message.split(": ").pop();
  const extension = await operationsHttp(
    new Request("http://operations.invalid/api/operations/extension/import", {
      method: "POST",
      headers: {
        Origin: "chrome-extension://" + "a".repeat(32),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        grant: token,
        payload: {
          sku: "TEST-SKU",
          title: "إضافة يدوية",
          quantity: 1,
          currency: "SAR",
        },
      }),
    }),
    ["extension", "import"],
  );
  assert.equal(extension.status, 200, await extension.text());
  const link = await execute(id, "invoices", "portal.link");
  assert.equal(link.status, 200);
  const tokenFromLink = link.body.message.split("#token=")[1];
  const exchange = await call("customer/exchange", "POST", {
    token: tokenFromLink,
  });
  assert.equal(exchange.status, 200);
  const customerCredentials = {
    cookie: exchange.cookie!.split(";")[0],
    csrf: exchange.body.csrf,
  };
  const customerView = await call(
    "customer/request?orderId=forged-other-order",
    "GET",
    undefined,
    customerCredentials,
  );
  assert.equal(customerView.status, 200);
  assert.equal(
    customerView.body.number,
    (await call("workspace")).body.data.orders[0].number,
  );
  assert.doesNotMatch(
    JSON.stringify(customerView.body),
    /supplier|cost|profit|reservations|SUPPLIER-MANUAL/,
  );
  assert.equal(
    (await call("workspace", "GET", undefined, customerCredentials)).status,
    401,
  );
  const beforeCount = (await call("workspace")).body.data.payments.length;
  const proof = await call(
    "customer/proof",
    "POST",
    {
      provider: "customer-provider",
      account: "local-account",
      reference: "CUSTOMER-REF-01",
      amount: "1",
      operationId: randomUUID(),
    },
    customerCredentials,
  );
  assert.equal(proof.status, 200);
  assert.equal(
    (await call("workspace")).body.data.payments.length,
    beforeCount,
  );
  assert.equal(
    (await call("customer/exchange", "POST", { token: tokenFromLink })).status,
    401,
  );
  const forged = await call("execute", "POST", {
    orderId: id,
    section: "invoices",
    actionId: "invoice.price",
    values: { basisPoints: "9000" },
    operationId: randomUUID(),
    revision: "1",
  });
  assert.equal(forged.status, 409);
  const deniedCsrf = await call(
    "command",
    "POST",
    { action: "customer", payload: {}, operationId: randomUUID() },
    { cookie, csrf: "bad" },
  );
  assert.equal(deniedCsrf.status, 403);
});
