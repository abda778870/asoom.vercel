// Actual HTTP and isolated durable database. Never uses production identity or customer records.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { operationsHttp } from "../src/lib/operations/http";
import { operationsDb, readState } from "../src/lib/operations/store";
import { newFlow, executeEngine } from "../src/lib/operations/service";
import { createSalesFixture } from "./fixtures/sales";
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-daily-security-"),
);
after(async () => {
  await (await operationsDb()).close();
});
type Credentials = { cookie: string; csrf: string };
async function call(
  path: string,
  input?: unknown,
  cred: Credentials = { cookie: "", csrf: "" },
  origin = "http://daily-security.invalid",
) {
  const r = await operationsHttp(
    new Request("http://daily-security.invalid/api/operations/" + path, {
      method: input ? "POST" : "GET",
      headers: {
        Host: "daily-security.invalid",
        Origin: origin,
        Cookie: cred.cookie,
        "X-ASOOM-CSRF": cred.csrf,
        "Content-Type": "application/json",
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    }),
    path.split("?")[0].split("/"),
  );
  return {
    status: r.status,
    body: await r.json(),
    cookie: r.headers.get("set-cookie"),
  };
}
async function login(username: string) {
  const r = await call("login", { username, password: "asoom-preview-2026" });
  assert.equal(r.status, 200);
  return { cookie: r.cookie!.split(";")[0], csrf: r.body.csrf } as Credentials;
}
test("daily HTTP: scoped admin reads, CSRF/origin checks, exact batch atomicity, retry deduplication, no customer access to supplier/advisor data", async () => {
  const db = await operationsDb(),
    admin = await login("preview"),
    staff = await login("viewer"),
    s = await readState(),
    actor = s.data.profiles[0];
  const base = createSalesFixture().orders[0];
  s.data.orders = [0, 1].map((i) => ({
    ...base,
    id: randomUUID(),
    number: 6000 + i,
    customerId: s.data.customers[0].id,
    departmentId: s.data.departments[0].id,
    currency: "SAR",
    total: 50,
    quantity: 1,
    pricingMode: "manual",
    items: undefined,
    cost: null,
  }));
  s.data.payments = [];
  s.flows = {};
  for (const o of s.data.orders) {
    const f = newFlow(o);
    s.flows[o.id] = f;
    executeEngine(s, actor, {
      orderId: o.id,
      section: "pricing",
      revision: String(s.revision),
      actionId: "invoice.approve",
      values: { reason: "isolated synthetic security test" },
    });
    f.reservations.push({
      id: randomUUID(),
      groupId: f.group.id,
      customerId: o.customerId,
      sku: f.lines[0].lineId,
      lineId: f.lines[0].lineId,
      reservedQuantity: 1,
      purchasedQuantity: 1,
      state: "purchased",
      revision: 1,
      createdAt: o.createdAt,
    });
  }
  await db.query("update workspace set body=$1 where id=1", [
    JSON.stringify(s),
  ]);
  for (const path of [
    "supplier-batch",
    "business-overview",
    "advisor-scenario?orderId=" + s.data.orders[0].id + "&basisPoints=1000",
  ]) {
    assert.equal((await call(path)).status, 401);
    assert.equal((await call(path, undefined, staff)).status, 403);
  }
  const candidates = await call("supplier-batch", undefined, admin);
  assert.equal(candidates.status, 200);
  assert.equal(candidates.body.orders.length, 2);
  const input = {
    revision: candidates.body.revision,
    currency: "SAR",
    reference: "SYNTHETIC-HTTP-BATCH",
    lines: s.data.orders.map((o, i) => ({
      orderId: o.id,
      lineId: s.flows[o.id].lines[0].lineId,
      amount: i ? "60" : "40",
    })),
    total: "90",
    coupon: "10",
    shared: "3",
    operationId: randomUUID(),
  };
  assert.equal(
    (await call("supplier-batch/preview", input, { ...admin, csrf: "" }))
      .status,
    403,
  );
  assert.equal(
    (
      await call(
        "supplier-batch/confirm",
        input,
        admin,
        "https://attacker.invalid",
      )
    ).status,
    403,
  );
  assert.equal(
    (await call("supplier-batch/preview", input, staff)).status,
    403,
  );
  assert.equal(
    (await call("supplier-batch/confirm", input, staff)).status,
    403,
  );
  const before = JSON.stringify(await readState());
  assert.equal(
    (await call("supplier-batch/preview", input, admin)).status,
    200,
  );
  assert.equal(JSON.stringify(await readState()), before);
  assert.equal(
    (await call("supplier-batch/confirm", { ...input, total: "89.99" }, admin))
      .status,
    409,
  );
  assert.equal(JSON.stringify(await readState()), before);
  const saved = await call("supplier-batch/confirm", input, admin);
  assert.equal(saved.status, 200);
  const after = JSON.stringify(await readState());
  assert.deepEqual(
    (await call("supplier-batch/confirm", input, admin)).body,
    saved.body,
  );
  assert.equal(
    JSON.stringify(await readState()),
    after,
    "same command retries do not change revision, invoice, cost or balances",
  );
  assert.equal(
    (await call("supplier-batch/confirm", { ...input, shared: "4" }, admin))
      .status,
    409,
  );
  assert.equal(
    (
      await call(
        "supplier-batch/confirm",
        {
          ...input,
          operationId: randomUUID(),
          revision: String((await readState()).revision),
        },
        admin,
      )
    ).status,
    409,
  );
  assert.equal(JSON.stringify(await readState()), after);
  const next = await readState();
  assert.equal(next.supplierBatches?.length, 1);
  assert.equal(next.advanced?.settlements.length, 2);
  assert.equal(next.data.payments.length, 0);
  assert.equal(
    next.data.orders.reduce((n, o) => n + Number(o.cost), 0),
    93,
  );
  const token =
    randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
  const { hash } = await import("../src/lib/operations/store");
  await db.query(
    "insert into customer_sessions(token_hash,csrf,order_id,expires_at) values($1,$2,$3,$4)",
    [hash(token), "customer-csrf", s.data.orders[0].id, Date.now() + 60000],
  );
  const customer = {
    cookie: "asoom_local_customer=" + token,
    csrf: "customer-csrf",
  };
  for (const path of [
    "supplier-batch",
    "business-overview",
    "advisor-scenario?orderId=" + s.data.orders[0].id + "&basisPoints=0",
  ])
    assert.equal((await call(path, undefined, customer)).status, 401);
  assert.equal(
    (await call("supplier-batch/confirm", input, customer)).status,
    401,
  );
  const visible = await call("customer/request", undefined, customer);
  assert.equal(visible.status, 200);
  const text = JSON.stringify(visible.body);
  for (const secret of [
    "costMinor",
    "supplierBatches",
    "couponMinor",
    "knownMargin",
    "SYNTHETIC-HTTP-BATCH",
  ])
    assert.equal(
      text.includes(secret),
      false,
      secret + " must remain internal",
    );
  const demoted = await readState();
  demoted.data.profiles.find((p) => p.id === actor.id)!.role = "staff";
  await db.query("update workspace set body=$1 where id=1", [
    JSON.stringify(demoted),
  ]);
  const demotedBefore = JSON.stringify(await readState());
  assert.equal(
    (await call("supplier-batch/confirm", input, admin)).status,
    403,
    "replayed administrative summaries are not disclosed after role demotion",
  );
  assert.equal(JSON.stringify(await readState()), demotedBefore);
});
