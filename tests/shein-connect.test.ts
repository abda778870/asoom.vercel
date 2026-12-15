import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSalesFixture } from "./fixtures/sales";
import { newFlow } from "../src/lib/operations/service";
import { sheinConnectPlan } from "../src/lib/operations/shein-connect";
import type { State } from "../src/lib/operations/store";
import { operationsDb } from "../src/lib/operations/store";
import { operationsHttp } from "../src/lib/operations/http";
import {
  validatePlan,
  loadProgress,
  setProgress,
  reviewSummary,
} from "../extensions/asoom-shein-connect/queue.mjs";
import {
  assertGrantValid,
  createPairingGrant,
  PAIRING_PERMISSION_SCOPE,
  validateExtensionPayload,
} from "../src/lib/v2/extension-contract";

function fixture() {
  const data = createSalesFixture(),
    actor = data.profiles[0];
  data.orders = [0, 1].map((n) => ({
    ...data.orders[0],
    id: `connect-${n}`,
    number: 10 + n,
    quantity: 2,
    total: 100,
    currency: "SAR" as const,
    pricingMode: "per_item" as const,
    items: [
      {
        name: "فستان",
        details:
          "المقاس: M · اللون: أسود · https://ar.shein.com/Dress-p-123456.html?session=PRIVATE&ref=tracking",
        quantity: 2,
        unitPrice: 50,
      },
    ],
  }));
  data.payments = data.orders.map((o, n) => ({
    id: `pay-${n}`,
    orderId: o.id,
    amount: n === 0 ? 100 : 25,
    createdAt: new Date().toISOString(),
    createdBy: actor.id,
  }));
  const state: State = {
    revision: 1,
    data,
    flows: Object.fromEntries(data.orders.map((o) => [o.id, newFlow(o)])),
    grants: [],
  };
  Object.values(state.flows).forEach((f) => (f.approved = true));
  return { state, actor };
}
test("CONNECT plan is admin-only, eligible only, canonical, stable, private and read-only", () => {
  const { state, actor } = fixture(),
    before = JSON.stringify(state);
  const plan = sheinConnectPlan(state, actor);
  assert.equal(validatePlan(plan), plan);
  assert.equal(plan.items.length, 1);
  assert.equal(plan.items[0].url, "https://ar.shein.com/item-p-123456.html");
  assert.equal(plan.items[0].quantity, 2);
  assert.equal(plan.items[0].orderId, "connect-0");
  assert.equal(sheinConnectPlan(state, actor).planId, plan.planId);
  for (const key of [
    "PRIVATE",
    "tracking",
    "customerName",
    "phone",
    "customerId",
  ])
    assert.equal(JSON.stringify(plan).includes(key), false);
  assert.equal(JSON.stringify(state), before);
  assert.throws(
    () => sheinConnectPlan(state, { ...actor, active: false }),
    /FORBIDDEN/,
  );
  assert.throws(
    () =>
      sheinConnectPlan(state, {
        ...actor,
        role: "staff",
        permissions: { ...actor.permissions, workAdmin: true },
      }),
    /FORBIDDEN/,
  );
  state.data.orders[0].items![0].details =
    "المقاس: XL · اللون: أسود · https://ar.shein.com/Dress-p-123456.html";
  state.flows["connect-0"] = newFlow(state.data.orders[0]);
  state.flows["connect-0"].approved = true;
  const changed = sheinConnectPlan(state, actor);
  assert.notEqual(changed.items[0].id, plan.items[0].id);
});
test("CONNECT import rejects unsafe payloads/links/duplicates, preserves retries without claiming external success", () => {
  const { state, actor } = fixture(),
    plan = sheinConnectPlan(state, actor);
  const progress = setProgress(
    loadProgress(plan, "{invalid"),
    plan.items[0].id,
    "reviewed",
  );
  assert.equal(
    reviewSummary(plan, loadProgress(plan, JSON.stringify(progress))).reviewed,
    1,
  );
  assert.equal(
    loadProgress(plan, JSON.stringify({ [plan.items[0].id]: "purchased" }))[
      plan.items[0].id
    ],
    "pending",
  );
  for (const url of [
    "javascript:alert(1)",
    "https://shein.com.evil.test/item-p-1.html",
    "https://user:pass@shein.com/item-p-1.html",
    "https://shein.com/item-p-1.html?token=private",
    "https://shein.com/item-p-1.html#secret",
  ]) {
    assert.throws(() =>
      validatePlan({ ...plan, items: [{ ...plan.items[0], url }] }),
    );
  }
  assert.throws(() => validatePlan({ ...plan, cookies: "secret" }));
  assert.throws(() =>
    validatePlan({ ...plan, items: [...plan.items, plan.items[0]] }),
  );
  assert.throws(() =>
    validatePlan({ ...plan, items: [{ ...plan.items[0], quantity: NaN }] }),
  );
  assert.throws(() => setProgress(progress, plan.items[0].id, "purchased"));
});
test("extension grant and payload reject nonfinite time, nested secrets and malformed financial values", () => {
  const grant = createPairingGrant({
    deviceId: "device",
    grantId: "grant",
    nowMs: 100,
    scope: PAIRING_PERMISSION_SCOPE,
  });
  for (const now of [NaN, Infinity, -1])
    assert.throws(() => assertGrantValid(grant, now), /INVALID_TIME/);
  assert.throws(
    () => assertGrantValid({ ...grant, expiresAt: Infinity }, 200),
    /INVALID_TIME/,
  );
  for (const value of [
    { sku: { cookies: "secret" } },
    { sku: "SKU", quantity: 1.5 },
    { sku: "SKU", quantity: "2" },
    { sku: "SKU", unitPriceMinor: "-1" },
    { sku: "SKU", currency: "XXX" },
  ])
    assert.throws(() => validateExtensionPayload(value));
  assert.deepEqual(
    validateExtensionPayload({
      sku: "SKU",
      quantity: 2,
      unitPriceMinor: "1250",
      currency: "SAR",
    }).fields,
    { sku: "SKU", quantity: 2, unitPriceMinor: "1250", currency: "SAR" },
  );
});
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-connect-http-"),
);
after(async () => {
  await (await operationsDb()).close();
});
test("CONNECT real HTTP requires original active admin and returns no-store plan without mutation", async () => {
  const call = (path: string, cookie = "", method = "GET", input?: unknown) =>
    operationsHttp(
      new Request(`http://operations.invalid/api/operations/${path}`, {
        method,
        headers: {
          Host: "operations.invalid",
          Origin: "http://operations.invalid",
          Cookie: cookie,
        },
        ...(input ? { body: JSON.stringify(input) } : {}),
      }),
      path.split("/"),
    );
  assert.equal((await call("shein-connect")).status, 401);
  for (const username of ["viewer", "preview"]) {
    const login = await call("login", "", "POST", {
      username,
      password: "asoom-preview-2026",
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const response = await call("shein-connect", cookie);
    assert.equal(response.status, username === "preview" ? 200 : 403);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    if (response.ok) validatePlan(await response.json());
  }
});
