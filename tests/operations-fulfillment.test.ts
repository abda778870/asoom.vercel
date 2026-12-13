import test from "node:test";
import assert from "node:assert/strict";
import { createSalesFixture } from "./fixtures/sales";
import { newFlow, executeEngine } from "../src/lib/operations/service";
import { recognizedRevenue } from "../src/lib/operations/advanced";
import {
  fulfilledLineQuantity,
  fullyFulfilled,
} from "../src/lib/operations/fulfillment";
import type { State } from "../src/lib/operations/store";

test("tracking and fee fulfilment are explicit; shipping is not a purchased product or automatically recognized revenue", () => {
  const data = createSalesFixture(),
    actor = data.profiles[0];
  const order = {
    ...data.orders[0],
    quantity: 2,
    total: 50,
    pricingMode: "per_item" as const,
    items: [
      { name: "منتج", details: "", quantity: 1, unitPrice: 40 },
      { name: "شحن", details: "", quantity: 1, unitPrice: 10 },
    ],
  };
  data.orders = [order];
  data.payments = [];
  const flow = newFlow(order),
    state: State = {
      revision: 1,
      data,
      flows: { [order.id]: flow },
      grants: [],
    };
  const run = (
    section: "pricing" | "shipping",
    actionId: string,
    values: Record<string, string>,
  ) =>
    executeEngine(state, actor, {
      section,
      actionId,
      values,
      orderId: order.id,
      revision: String(state.revision),
    });
  run("pricing", "invoice.line:" + flow.lines[1].lineId, {
    feeClass: "shipping",
    discountKind: "none",
    discountValue: "0",
  });
  run("pricing", "invoice.approve", {
    reason: "اعتماد اصطناعي لاختبار سياسة الشحن",
  });
  flow.parcels.push({
    id: "parcel-fixture",
    orderId: order.id,
    lineId: flow.lines[0].lineId,
    reservationId: "reservation-fixture",
    quantity: 1,
    deliveredQuantity: 0,
    damagedQuantity: 0,
    missingQuantity: 0,
    stage: "in-parcel",
  });
  run("shipping", "parcel.track:parcel-fixture", {
    carrier: "ناقل اصطناعي",
    tracking: "TEST-TRACK-001",
  });
  assert.equal(flow.parcels[0].tracking, "TEST-TRACK-001");
  assert.equal(flow.parcels[0].trackingBy, actor.id);
  run("shipping", "parcel.deliver:parcel-fixture", {
    quantity: "1",
    damaged: "0",
    missing: "0",
  });
  assert.equal(fulfilledLineQuantity(flow, flow.lines[1].lineId), 0);
  assert.equal(recognizedRevenue(order, flow, "0"), BigInt(4000));
  assert.equal(fullyFulfilled(flow), false);
  run("shipping", "fee.fulfill:" + flow.lines[1].lineId, {
    reference: "إيصال تنفيذ شحن اصطناعي موثق",
  });
  assert.equal(fullyFulfilled(flow), true);
  assert.equal(order.status, "completed");
  assert.equal(recognizedRevenue(order, flow, "0"), BigInt(5000));
  assert.throws(() =>
    run("shipping", "fee.fulfill:" + flow.lines[1].lineId, {
      reference: "duplicate",
    }),
  );
});
