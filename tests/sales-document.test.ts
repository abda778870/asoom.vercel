import { test } from "node:test";
import assert from "node:assert/strict";
import {
  customerStatement,
  documentPages,
  orderDocument,
  statementCurrencies,
} from "../src/lib/sales-document";
import { emptyData, type Order, type Customer } from "../src/lib/domain";
const customer: Customer = {
  id: "customer",
  name: "سارة",
  phone: "777123456",
  city: "عدن",
  tag: "trusted",
};
const order: Order = {
  id: "o",
  customerId: customer.id,
  departmentId: "d",
  number: 1001,
  product: "منتج",
  details: "",
  batch: "",
  quantity: 1,
  total: 100,
  cost: 60,
  currency: "SAR",
  status: "pending",
  paymentMethod: "deposit",
  createdAt: "2026-11-28T12:00:00Z",
  createdBy: "موظفة",
};
const issued = "2026-11-28T12:00:00Z";
test("50 short products yield five pages without changing totals, zero prices, pictures or manual pricing", () => {
  const input = {
    ...order,
    total: 1225,
    items: Array.from({ length: 50 }, (_, i) => ({
      name: `منتج ${i + 1}`,
      details: "تفاصيل",
      quantity: 1,
      unitPrice: i,
      imageUrl: `signed-${i}`,
    })),
    pricingMode: "per_item" as const,
  };
  const before = structuredClone(input),
    doc = orderDocument(input, customer, []),
    pages = documentPages(doc);
  assert.deepEqual(
    pages.map((p) => p.length),
    [10, 10, 10, 10, 10],
  );
  assert.deepEqual(
    pages.flat().map((r) => r.name),
    input.items.map((i) => i.name),
  );
  assert.equal(pages[0][0].amount, 0);
  assert.equal(pages[4][9].imageUrl, "signed-49");
  assert.deepEqual(input, before);
  assert.equal(
    orderDocument({ ...input, pricingMode: "manual" }, customer, []).rows[0]
      .amount,
    undefined,
  );
  assert.equal(doc.total, 1225);
  assert.doesNotMatch(JSON.stringify(doc), /"cost"|createdBy/);
});
test("customer statements include all 50 orders once, sorted, with exact per-order payments and grand totals", () => {
  const data = structuredClone(emptyData);
  data.customers = [customer];
  data.orders = Array.from({ length: 50 }, (_, i) => ({
    ...order,
    id: `o-${i}`,
    number: 1001 + i,
    product: `طلب ${i + 1}`,
  })).reverse();
  data.payments = [
    {
      id: "p",
      orderId: "o-0",
      amount: 25,
      createdBy: "old",
      createdAt: issued,
    },
  ];
  const before = structuredClone(data),
    doc = customerStatement(data, customer, "SAR", issued),
    pages = documentPages(doc);
  assert.equal(doc.rows.length, 50);
  assert.deepEqual(
    pages.map((p) => p.length),
    [10, 10, 10, 10, 10],
  );
  assert.deepEqual(
    pages.flat().map((r) => r.reference),
    Array.from({ length: 50 }, (_, i) => `AS-${1001 + i}`),
  );
  assert.equal(doc.rows[0].paid, 25);
  assert.equal(doc.rows[0].due, 75);
  assert.equal(doc.total, 5000);
  assert.equal(doc.paid, 25);
  assert.equal(doc.due, 4975);
  assert.deepEqual(data, before);
});
test("statements separate currencies and customers and explicitly exclude cancelled orders", () => {
  const data = structuredClone(emptyData);
  data.orders = [
    order,
    { ...order, id: "usd", currency: "USD" },
    { ...order, id: "other", customerId: "other" },
    { ...order, id: "cancel", status: "cancelled", currency: "YER" },
  ];
  data.payments = [
    {
      id: "p",
      orderId: "usd",
      amount: 20,
      createdAt: issued,
      createdBy: "actor",
    },
  ];
  assert.deepEqual(statementCurrencies(data, customer.id), ["SAR", "USD"]);
  const sar = customerStatement(data, customer, "SAR", issued),
    usd = customerStatement(data, customer, "USD", issued);
  assert.equal(sar.rows.length, 1);
  assert.equal(sar.paid, 0);
  assert.equal(usd.paid, 20);
  assert.equal(usd.due, 80);
  assert.notEqual(sar.fileBase, usd.fileBase);
  assert.match(sar.note, /الملغاة والسلة غير مشمولة/);
  assert.equal(customerStatement(data, customer, "YER", issued).rows.length, 0);
});
test("long free text becomes labelled continuation rows, preserving every character and charging each line once", () => {
  const detail = "مواصفات\n".repeat(375);
  const doc = orderDocument(
    {
      ...order,
      pricingMode: "per_item",
      items: [
        { name: "منتج طويل", details: detail, quantity: 2, unitPrice: 50 },
      ],
    },
    customer,
    [],
  );
  const rows = documentPages(doc).flat();
  assert.ok(rows.length > 10);
  assert.equal(rows.map((r) => r.details).join(""), detail);
  assert.equal(rows.filter((r) => r.amount !== undefined).length, 1);
  assert.ok(
    rows
      .slice(1)
      .every(
        (r) =>
          r.continuation && r.quantity === undefined && r.amount === undefined,
      ),
  );
  assert.ok(documentPages(doc).every((page) => page.length <= 10));
  assert.equal(doc.total, 100);
});
test("optional order-level notes and the legacy image survive without assigning them to arbitrary products", () => {
  const doc = orderDocument(
    {
      ...order,
      image: "legacy-signed",
      details: "ملاحظة مستقلة",
      items: [{ name: "منتج", quantity: 1, details: "وصف", unitPrice: null }],
    },
    customer,
    [],
  );
  assert.equal(doc.legacyImage, "legacy-signed");
  assert.equal(doc.rows[0].imageUrl, undefined);
  assert.equal(doc.rows[1].details, "ملاحظة مستقلة");
  assert.equal(doc.rows[1].quantity, undefined);
  assert.equal(
    documentPages(doc)
      .flat()
      .filter((r) => r.key === "order-notes").length,
    1,
  );
});
test("statement money is added in integer cents instead of accumulating fractional errors", () => {
  const data = structuredClone(emptyData);
  data.orders = [
    { ...order, id: "a", total: 0.1 },
    { ...order, id: "b", total: 0.2 },
  ];
  assert.equal(customerStatement(data, customer, "SAR", issued).total, 0.3);
});

test("continuations preserve Arabic diacritics and whole emoji, and newline-heavy notes do not create giant rows", () => {
  const detail = "عَطر 🌷🧕🏽\n".repeat(100);
  const doc = orderDocument({ ...order, details: detail }, customer, []);
  const rows = documentPages(doc).flat();
  assert.equal(rows.map((row) => row.details).join(""), detail);
  assert.ok(rows.every((row) => (row.details.match(/\n/g) || []).length <= 4));
  assert.ok(rows.every((row) => !/[\uD800-\uDBFF]$/.test(row.details)));
  assert.ok(documentPages(doc).length > 1);
});
