import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeOrderItems,
  prepareItemDrafts,
  itemSearchText,
} from "../src/lib/order-items";
test("item pricing uses integer cents, free-text optional specifications, and manual pricing omits unit prices", () => {
  const rows = [
    { name: " ألماس 23 ", details: "", quantity: 3, unitPrice: 0.1 },
    { name: "ثاني", details: "أي مقاس أو موديل", quantity: 2, unitPrice: 0.2 },
  ];
  const result = normalizeOrderItems(rows, "per_item");
  assert.equal(result.total, 0.7);
  assert.equal(result.quantity, 5);
  assert.equal(result.items[0].name, "ألماس 23");
  const manual = normalizeOrderItems(rows, "manual");
  assert.equal(manual.total, null);
  assert.ok(manual.items.every((i) => i.unitPrice === null));
  assert.ok(
    itemSearchText({
      product: "أول",
      details: "",
      items: result.items,
    }).includes("أي مقاس"),
  );
  assert.throws(() =>
    prepareItemDrafts(
      [{ key: "a", name: "a", details: "", quantity: "1", unitPrice: "" }],
      "per_item",
    ),
  );
  for (const rows of [
    [],
    Array.from({ length: 51 }, () => ({
      name: "x",
      quantity: 1,
      unitPrice: 1,
    })),
    [{ name: "x", quantity: 1.5, unitPrice: 1 }],
    [{ name: "x", quantity: 1, unitPrice: 0.001 }],
    [{ name: " ", quantity: 1, unitPrice: 1 }],
    [{ name: "x", quantity: 10000, unitPrice: 99999999999 }],
  ])
    assert.throws(() => normalizeOrderItems(rows, "per_item"));
});

import { invoiceText, orderProductsText, type Order } from "../src/lib/domain";
test("invoice text and CSV product descriptions retain all lines, quantities and chosen pricing mode", () => {
  const order: Order = {
    id: "o",
    number: 1,
    customerId: "c",
    departmentId: "d",
    product: "first + 1",
    details: "",
    batch: "",
    quantity: 3,
    total: 50,
    cost: null,
    currency: "SAR",
    status: "pending",
    paymentMethod: "delivery",
    createdAt: "2026-11-28",
    createdBy: "owner",
    pricingMode: "per_item",
    items: [
      { name: "ألماس 23", details: "", quantity: 2, unitPrice: 10 },
      { name: "ثاني", details: "تفصيل حر", quantity: 1, unitPrice: 30 },
    ],
  };
  const text = invoiceText(
    order,
    { id: "c", name: "عميلة", phone: "777123456", city: "عدن", tag: "trusted" },
    [],
  );
  for (const part of [
    "ألماس 23",
    "ثاني",
    "تفصيل حر",
    "الكمية: 2",
    "سعر الوحدة:",
    "المجموع:",
  ])
    assert.ok(text.includes(part));
  assert.ok(orderProductsText(order).includes("ثاني"));
  assert.ok(
    !orderProductsText({ ...order, pricingMode: "manual" }).includes(
      "سعر الوحدة:",
    ),
  );
  assert.ok(
    orderProductsText({ ...order, items: null }).includes(order.product),
  );
});

test("item photos retain canonical paths, never signed URLs or draft blobs", () => {
  const path =
    "00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000099.jpg";
  const parsed = normalizeOrderItems(
    [
      {
        name: "a",
        quantity: 1,
        image: path,
        imageUrl: "https://signed.test/secret",
      },
      { name: "b", quantity: 2 },
    ],
    "manual",
  );
  assert.equal(parsed.items[0].image, path);
  assert.equal(parsed.items[0].imageUrl, undefined);
  assert.equal(parsed.items[1].image, undefined);
  assert.equal(
    prepareItemDrafts(
      [
        {
          key: "a",
          name: "a",
          quantity: "1",
          details: "",
          unitPrice: "",
          imagePath: path,
          imageUrl: "https://signed.test",
          image: "data:image/jpeg;base64,foo",
        },
      ],
      "manual",
    ).items[0].image,
    path,
  );
  for (const image of [
    "data:image/jpeg;base64,foo",
    "https://evil.test/x.jpg",
    "../x.jpg",
    {},
    "",
  ])
    assert.throws(() =>
      normalizeOrderItems([{ name: "a", quantity: 1, image }], "manual"),
    );
});
