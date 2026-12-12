// One linked real-server fixture from customer creation through final reports. No provider network calls.
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
const base = "http://127.0.0.1:3000/api/operations/",
  out = "reports/ASOOM-FINAL-VERIFICATION-001";
const evidence = [],
  admin = { cookie: "", csrf: "" },
  client = { cookie: "", csrf: "" };
async function api(
  path,
  method = "GET",
  value,
  credentials = admin,
  expected = 200,
) {
  const r = await fetch(base + path, {
    method,
    headers: {
      Origin: "http://127.0.0.1:3000",
      Cookie: credentials.cookie,
      "X-ASOOM-CSRF": credentials.csrf,
      ...(value instanceof Uint8Array
        ? {}
        : { "Content-Type": "application/json" }),
    },
    ...(value === undefined
      ? {}
      : { body: value instanceof Uint8Array ? value : JSON.stringify(value) }),
  });
  const json = (r.headers.get("content-type") || "").includes("json")
    ? await r.json()
    : new Uint8Array(await r.arrayBuffer());
  evidence.push({
    path: path.split("?")[0],
    method,
    status: r.status,
    expected,
  });
  assert.equal(r.status, expected, JSON.stringify(json));
  if (r.headers.get("set-cookie"))
    credentials.cookie = r.headers.get("set-cookie").split(";")[0];
  if (json.csrf) credentials.csrf = json.csrf;
  return json;
}
async function panel(orderId, section) {
  return api("panel?" + new URLSearchParams({ orderId, section }));
}
async function engine(orderId, section, actionId, values = {}) {
  const p = await panel(orderId, section);
  return api("execute", "POST", {
    orderId,
    section,
    actionId,
    revision: p.revision,
    operationId: randomUUID(),
    values,
  });
}
async function advance(orderId, actionId, values = {}) {
  const p = await api("advanced?orderId=" + orderId);
  return api("advanced", "POST", {
    orderId,
    actionId,
    revision: p.revision,
    operationId: randomUUID(),
    values,
  });
}
try {
  await api("login", "POST", {
    username: "preview",
    password: "asoom-preview-2026",
  });
  const initial = await api("workspace");
  assert.equal(initial.profile.username, "preview");
  assert.match(initial.profile.name, /المعاينة/);
  const customerId = randomUUID();
  await api("command", "POST", {
    action: "customer",
    operationId: randomUUID(),
    payload: {
      id: customerId,
      name: "FINAL-001 fixture " + randomUUID().slice(0, 6),
      phone: "967700000000",
      city: "fixture",
      tag: "trusted",
    },
  });
  const invitation = await api("intake/admin/invite", "POST", { customerId });
  const share = await api("intake/admin/share", "POST", {
    path: invitation.path,
  });
  assert.match(share.url, /^https:\/\/wa.me\//);
  assert.equal(share.deliveryClaimed, false);
  await api(
    "intake/customer/exchange",
    "POST",
    { token: invitation.path.split("#token=")[1] },
    client,
  );
  await api("intake/customer/session", "GET", undefined, client);
  await api("workspace", "GET", undefined, client, 401);
  const image = await sharp({
      create: { width: 80, height: 80, channels: 3, background: "#cf6b85" },
    })
      .jpeg()
      .toBuffer(),
    upload = randomUUID();
  await api(
    "intake/customer/upload/init",
    "POST",
    {
      id: upload,
      size: image.length,
      sha256: createHash("sha256").update(image).digest("hex"),
    },
    client,
  );
  await api(
    "intake/customer/upload/" + upload + "/chunk/0",
    "PUT",
    image,
    client,
  );
  await api("intake/customer/upload/complete", "POST", { id: upload }, client);
  const items = [
    {
      id: randomUUID(),
      uploadId: upload,
      url: "",
      quantity: 1,
      note: "photo only",
    },
    {
      id: randomUUID(),
      url: "https://example.invalid/final-linked",
      quantity: 1,
      note: "link only",
    },
    {
      id: randomUUID(),
      uploadId: upload,
      url: "https://example.invalid/final-both",
      quantity: 2,
      note: "both",
    },
  ];
  for (const item of items)
    await api("intake/customer/item", "POST", item, client);
  await api("intake/customer/item", "POST", items[0], client);
  assert.equal(
    (await api("intake/customer/request", "GET", undefined, client)).count,
    3,
  );
  await api("intake/customer/submit", "POST", {}, client);
  const inbox = await api("intake/admin/request/" + invitation.requestId);
  assert.equal(inbox.state, "submitted");
  assert.equal(inbox.count, 3);
  for (const [i, item] of items.entries())
    await api("intake/admin/price", "POST", {
      requestId: invitation.requestId,
      itemId: item.id,
      name: "FINAL-001 product " + i,
      unitPrice: "100",
      currency: "SAR",
    });
  const orderId = randomUUID(),
    conversion = {
      requestId: invitation.requestId,
      orderId,
      currency: "SAR",
      departmentId: initial.data.departments[0].id,
    };
  await api("intake/admin/create-order", "POST", conversion);
  await api("intake/admin/create-order", "POST", conversion);
  let workspace = await api("workspace");
  assert.equal(workspace.data.orders.filter((o) => o.id === orderId).length, 1);
  assert.equal(workspace.data.orders.find((o) => o.id === orderId).total, 400);
  await engine(orderId, "invoices", "invoice.approve", {
    reason: "FINAL-001 explicit human approval",
  });
  const beforePayments = workspace.data.payments.length;
  const values = {
    provider: "FINAL-001",
    account: "LOCAL",
    reference: randomUUID(),
    amount: "430",
  };
  await engine(orderId, "transfers", "transfer.submit", values);
  workspace = await api("workspace");
  assert.equal(
    workspace.data.payments.length,
    beforePayments,
    "proof is not payment",
  );
  const approve = (await panel(orderId, "transfers")).actions.find((a) =>
    a.id.startsWith("transfer.approve:"),
  );
  assert.ok(approve);
  await engine(orderId, "transfers", approve.id);
  await api(
    "execute",
    "POST",
    {
      orderId,
      section: "transfers",
      actionId: approve.id,
      revision: (await panel(orderId, "transfers")).revision,
      operationId: randomUUID(),
      values: {},
    },
    admin,
    403,
  );
  await advance(orderId, "excess.wallet", {
    amount: "15",
    reference: "F-W-" + randomUUID(),
    consent: "fixture documented customer consent 15 SAR",
  });
  await advance(orderId, "excess.refund", {
    amount: "15",
    reference: "F-E-" + randomUUID(),
  });
  const lines = (await panel(orderId, "pricing")).records;
  for (const line of lines)
    await engine(orderId, "purchase", "purchase.reserve", {
      lineId: line.id,
      quantity: line.title.endsWith("2") ? "2" : "1",
    });
  const confirmations = (await panel(orderId, "purchase")).actions.filter((a) =>
    a.id.startsWith("purchase.confirm:"),
  );
  assert.equal(confirmations.length, 3);
  for (const a of confirmations) {
    const lineIndex = confirmations.indexOf(a);
    await engine(orderId, "purchase", a.id, {
      quantity: lineIndex === 2 ? "2" : "1",
      reference: "F-SUP-" + randomUUID(),
    });
  }
  const costs = lines.map((l, i) => ({
    lineId: l.id,
    amount: i === 2 ? "100" : "50",
  }));
  await advance(orderId, "supplier.match", {
    reference: "F-INV-" + randomUUID(),
    lines: JSON.stringify(costs),
    total: "190",
    coupon: "10",
    shared: "10",
  });
  const creates = (await panel(orderId, "shipping")).actions.filter((a) =>
    a.id.startsWith("parcel.create:"),
  );
  for (const [i, a] of creates.entries())
    await engine(orderId, "shipping", a.id, { quantity: i === 2 ? "2" : "1" });
  for (const a of (await panel(orderId, "shipping")).actions.filter((a) =>
    a.id.startsWith("parcel.pack:"),
  ))
    await engine(orderId, "shipping", a.id);
  const deliveries = (await panel(orderId, "shipping")).actions.filter((a) =>
    a.id.startsWith("parcel.deliver:"),
  );
  for (const [i, a] of deliveries.entries()) {
    await engine(orderId, "shipping", a.id, {
      quantity: "1",
      damaged: "0",
      missing: "0",
    });
    if (i === 2)
      await engine(orderId, "shipping", a.id, {
        quantity: "1",
        damaged: "0",
        missing: "0",
      });
  }
  workspace = await api("workspace");
  assert.equal(
    workspace.data.orders.find((o) => o.id === orderId).status,
    "completed",
  );
  assert.equal(
    workspace.data.orders.find((o) => o.id === orderId).total,
    400,
    "supplier coupon never reprices customer invoice",
  );
  assert.equal(workspace.data.orders.find((o) => o.id === orderId).cost, 200);
  await advance(orderId, "opportunity.generate");
  const day = new Date().toISOString().slice(0, 10);
  await advance(orderId, "target.create", {
    kind: "sales",
    amount: "500",
    from: day,
    to: day,
  });
  const report = await api("advanced?orderId=" + orderId);
  assert.equal(report.facts.revenue, "40000");
  assert.equal(report.facts.excess, "0.00 SAR");
  assert.equal(report.facts.wallet, "15.00 SAR");
  assert.equal(report.facts.profit, "20000");
  assert.equal(report.targets[0].progress.varianceMinor, "-10000");
  await panel(orderId, "advisor");
  const jobId = randomUUID();
  await api("schedules/create", "POST", {
    id: jobId,
    orderId,
    intervalMinutes: 1440,
    nextAt: new Date(Date.now() - 60000).toISOString(),
    timezone: "Asia/Aden",
  });
  await api("schedules/run", "POST", {});
  const scheduled = await api("schedules");
  assert.equal(scheduled.runs.filter((r) => r.job_id === jobId).length, 1);
  await api("schedules/run", "POST", {});
  assert.equal(
    (await api("schedules")).runs.filter((r) => r.job_id === jobId).length,
    1,
  );
  await api("schedules/toggle", "POST", { id: jobId, enabled: false });
  const view = await api("intake/customer/request", "GET", undefined, client);
  assert.doesNotMatch(
    JSON.stringify(view),
    /supplier|profit|costMinor|approvedBy/,
  );
  await api("intake/customer/logout", "POST", {}, client);
  await api("intake/customer/request", "GET", undefined, client, 401);
  await api("logout", "POST", {});
  await api("workspace", "GET", undefined, admin, 401);
  await api("login", "POST", {
    username: "preview",
    password: "asoom-preview-2026",
  });
  workspace = await api("workspace");
  assert.equal(
    workspace.data.orders.find((o) => o.id === orderId).status,
    "completed",
  );
  await writeFile(
    out + "/linked-flow.json",
    JSON.stringify(
      {
        status: "PASS",
        scope:
          "Single fixture, actual local HTTP runtime and transactional database; no mocked business responses",
        orderId,
        requestId: invitation.requestId,
        customerCreated: true,
        whatsAppLinkGenerated: true,
        whatsAppMessageSent: "NOT RUN — manual external action",
        products: 3,
        photosOnlyLinksOnlyBoth: true,
        proofNotPayment: true,
        receiptCountForOrder: workspace.data.payments.filter(
          (p) => p.orderId === orderId,
        ).length,
        invoiceTotal: 400,
        supplierCost: 200,
        recognizedRevenueMinor: report.facts.revenue,
        profitMinor: report.facts.profit,
        walletLiability: report.facts.wallet,
        logoutReentryPersisted: true,
        scheduleDeduplicated: true,
        requests: evidence,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    "PASS: one linked real-server customer intake -> priced approved invoice -> financial/excess -> purchases -> settlement -> partial/full delivery -> reports -> logout/reentry.",
  );
} catch (e) {
  await writeFile(
    out + "/linked-flow-failure.json",
    JSON.stringify(
      { status: "FAIL", error: e.message, requests: evidence },
      null,
      2,
    ) + "\n",
  );
  throw e;
}
