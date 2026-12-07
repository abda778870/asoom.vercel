import { test } from "node:test";
import assert from "node:assert/strict";
import { invoicePages, invoiceImageName } from "../src/lib/invoice-layout";
import type { Order } from "../src/lib/domain";
const order: Order = {
  id: "order",
  number: 25,
  customerId: "c",
  departmentId: "d",
  product: "قديم",
  batch: "",
  details: "وصف حر",
  quantity: 3,
  total: 700,
  cost: null,
  currency: "SAR",
  status: "pending",
  paymentMethod: "deposit",
  createdAt: "2026-11-28",
  createdBy: "موظفة",
};
test("invoice pages retain all 50 products once in stable order and never recalculate financial data", () => {
  const items = Array.from({ length: 50 }, (_, i) => ({
    name: `منتج ${i + 1}`,
    details: "مقاس ومواصفات",
    quantity: 1,
    unitPrice: i,
    image: `private/${i}.jpg`,
    imageUrl: `signed/${i}`,
  }));
  const input = { ...order, items, pricingMode: "per_item" as const };
  const before = structuredClone(input);
  const pages = invoicePages(input);
  assert.deepEqual(
    pages.map((p) => p.length),
    [...Array(12).fill(4), 2],
  );
  assert.deepEqual(pages.flat(), items);
  assert.deepEqual(input, before);
  assert.equal(pages[0][0].unitPrice, 0);
  assert.equal(
    input.total,
    700,
    "rendering must not silently replace authoritative order totals",
  );
});
test("manual and legacy invoices do not invent item prices or reassign legacy images", () => {
  for (const items of [undefined, null, []]) {
    const input = { ...order, image: "legacy-photo", items };
    assert.deepEqual(invoicePages(input), [
      [
        {
          name: order.product,
          details: order.details,
          quantity: order.quantity,
          unitPrice: null,
        },
      ],
    ]);
    assert.equal(input.image, "legacy-photo");
  }
  const manual = {
    ...order,
    items: [{ name: "واحد", details: "", quantity: 3, unitPrice: null }],
  };
  assert.equal(invoicePages(manual).length, 1);
  assert.equal(invoicePages(manual)[0][0].unitPrice, null);
});
test("invoice image names distinguish every page while keeping single-page filenames compatible", () => {
  assert.equal(invoiceImageName(25, 1, 1), "AS-25.png");
  assert.equal(invoiceImageName(25, 1, 7), "AS-25-1-of-7.png");
  assert.equal(invoiceImageName(25, 7, 7), "AS-25-7-of-7.png");
});

test("WhatsApp pages stop at four products without clipping long specifications", () => {
  const detail = "مواصفات طويلة واختيارية ".repeat(120);
  for (const [count, lengths] of [
    [4, [4]],
    [5, [4, 1]],
    [8, [4, 4]],
    [9, [4, 4, 1]],
  ] as const) {
    const items = Array.from({ length: count }, (_, index) => ({
      name: `منتج ${index + 1}`,
      details: detail,
      quantity: 1,
      unitPrice: null,
    }));
    const pages = invoicePages({ ...order, items });
    assert.deepEqual(
      pages.map((page) => page.length),
      lengths,
    );
    assert.deepEqual(pages.flat(), items);
    assert.equal(pages.at(-1)!.at(-1)!.details, detail);
  }
});
