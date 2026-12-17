import { test } from "node:test";
import assert from "node:assert/strict";
import { createSalesFixture } from "./fixtures/sales";
import { applyLocalCommand } from "./helpers/legacy-operations";
import {
  invoiceText,
  paidFor,
  remaining,
  totals,
  validatePayment,
  whatsappLink,
} from "../src/lib/domain";
test("currencies are isolated and expense subtracts only its own currency", () => {
  const d = createSalesFixture();
  const sar = totals(d, "SAR"),
    yer = totals(d, "YER"),
    usd = totals(d, "USD");
  assert.equal(yer.sales, 18000);
  assert.equal(usd.sales, 240);
  assert.equal(sar.expenses, 85);
  assert.equal(yer.expenses, 0);
  assert.equal(
    sar.sales + yer.sales + usd.sales,
    d.orders.reduce((s, o) => s + o.total, 0),
  );
  assert.equal(sar.due, sar.sales - sar.paid);
});
test("payments reject zero, NaN, overpayment and cancelled order", () => {
  const d = createSalesFixture();
  const o = d.orders[0];
  assert.throws(() => validatePayment(o, d.payments, 0));
  assert.throws(() => validatePayment(o, d.payments, NaN));
  assert.throws(() => validatePayment(o, d.payments, Infinity));
  assert.throws(() =>
    validatePayment(o, d.payments, remaining(o, d.payments) + 1),
  );
  assert.throws(() => validatePayment({ ...o, status: "cancelled" }, [], 1));
  assert.doesNotThrow(() =>
    validatePayment(o, d.payments, remaining(o, d.payments)),
  );
});
test("settlement is atomic in local reducer and records user; no mutation of old data", () => {
  const d = createSalesFixture();
  const o = d.orders[0],
    old = d.payments.length;
  const next = applyLocalCommand(
    d,
    "payment",
    { orderId: o.id, amount: remaining(o, d.payments) },
    d.profiles[0],
  );
  assert.equal(remaining(o, next.payments), 0);
  assert.equal(d.payments.length, old);
  assert.equal(next.activities[0].user, "أسوم");
  assert.equal(paidFor(o.id, next.payments), o.total);
});
test("staff permission and safe department deletion", () => {
  const d = createSalesFixture();
  assert.throws(() =>
    applyLocalCommand(d, "deleteOrder", { id: d.orders[0].id }, d.profiles[1]),
  );
  assert.throws(() =>
    applyLocalCommand(d, "deleteDepartment", { id: "shein" }, d.profiles[0]),
  );
  assert.throws(() =>
    applyLocalCommand(
      d,
      "expense",
      { title: "شحن", amount: 1, currency: "SAR" },
      d.profiles[1],
    ),
  );
});
test("batch update stays in the department, media deletion requires settlement", () => {
  const d = createSalesFixture();
  const next = applyLocalCommand(
    d,
    "batch",
    { batch: "SH-024", departmentId: "shein", status: "completed" },
    d.profiles[0],
  );
  assert.ok(
    next.orders
      .filter((o) => o.batch === "SH-024")
      .every((o) => o.status === "completed"),
  );
  assert.equal(
    next.orders.find((o) => o.departmentId === "phone")!.status,
    d.orders.find((o) => o.departmentId === "phone")!.status,
  );
  assert.throws(() =>
    applyLocalCommand(d, "deleteImage", { id: d.orders[0].id }, d.profiles[0]),
  );
});
test("unknown cost is excluded and disclosed, not silently treated as zero", () => {
  const d = createSalesFixture();
  d.orders = [{ ...d.orders[0], cost: null }];
  d.expenses = [];
  const s = totals(d, "SAR");
  assert.equal(s.profit, 0);
  assert.equal(s.unknownCosts, 1);
});
test("invoice preserves currency and whatsapp normalizes Yemen phone", () => {
  const d = createSalesFixture();
  const text = invoiceText(d.orders[0], d.customers[0], d.payments);
  assert.match(text, /AS-1048/);
  assert.match(text, /ر\.س/);
  assert.ok(
    whatsappLink("777123456", text).startsWith(
      "https://wa.me/967777123456?text=",
    ),
  );
});
test("one credit cannot hide another order's debt; use cents and isolate cancelled records", () => {
  const d = createSalesFixture();
  d.orders = ["a", "b", "c"].map((id) => ({
    ...d.orders[0],
    id,
    total: 0.3,
    currency: "SAR",
    status: id === "c" ? "cancelled" : "pending",
  }));
  d.payments = [0.1, 0.2, 0.1].map((amount, i) => ({
    ...d.payments[0],
    id: String(i),
    orderId: "a",
    amount,
  }));
  const result = totals(d, "SAR");
  assert.equal(result.due, 0.3);
  assert.equal(result.credit, 0.1);
  assert.equal(result.paid, 0.4);
  assert.equal(result.sales, 0.6);
  assert.equal(remaining(d.orders[0], d.payments.slice(0, 2)), 0);
  assert.throws(() => validatePayment(d.orders[1], [], 0.001));
});

test("customer copies omit intake references and separate source links without changing the order", async () => {
  const { orderDocument } = await import("../src/lib/sales-document");
  const d = createSalesFixture(),
    details =
      "المقاس: XL · اللون: أسود · https://ar.shein.com/Item-p-123456.html · مرجع استقبال: abc";
  const order = { ...d.orders[0], items: undefined, details };
  const doc = orderDocument(order, d.customers[0], d.payments);
  assert.equal(doc.rows[0].details, "المقاس: XL · اللون: أسود");
  assert.doesNotMatch(
    invoiceText(order, d.customers[0], d.payments),
    /abc|shein\.com/,
  );
  assert.equal(order.details, details);
});
