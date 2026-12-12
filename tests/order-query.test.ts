import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOrderSearch, queryOrders } from "../src/lib/order-query";
import { createSalesFixture } from "./fixtures/sales";

function fixture() {
  const data = createSalesFixture();
  data.customers[0].name = "أَحْمَد علي";
  data.customers[0].phone = "967777123451";
  data.orders[0].items = [
    { name: "حقيبة", details: "لون بيج SKU-A", quantity: 1, unitPrice: null },
  ];
  data.orders[0].createdAt = "2026-11-27T21:30:00.000Z";
  return data;
}

test("order search normalizes Arabic/Persian digits, vowel marks and invoice prefix without rewriting input", () => {
  assert.equal(normalizeOrderSearch(" #AS-١٠٤٨ "), "1048");
  assert.equal(normalizeOrderSearch("AS-۱۰۴۸"), "1048");
  assert.equal(normalizeOrderSearch("أَحْـمَد  على"), "احمد علي");
});

test("invoice reference, Arabic names, telephone and product details are searchable together", () => {
  const d = fixture();
  for (const text of [
    "#AS-١٠٤٨",
    "احمد حقيبة بيج",
    "+٩٦٧ (٧٧٧) ١٢٣٤٥١ SKU-A",
  ]) {
    assert.deepEqual(
      queryOrders(d.orders, d.customers, d.payments, { text }).orders.map(
        (o) => o.id,
      ),
      [d.orders[0].id],
    );
  }
  assert.equal(
    queryOrders(d.orders, d.customers, d.payments, { text: "احمد مفقود" })
      .orders.length,
    0,
  );
});

test("matching does not index supplier cost or staff metadata", () => {
  const d = fixture();
  d.orders[0].cost = 741852963;
  d.orders[0].createdBy = "private-staff-marker";
  for (const text of ["741852963", "private-staff-marker"])
    assert.equal(
      queryOrders(d.orders, d.customers, d.payments, { text }).orders.length,
      0,
    );
});

test("Aden calendar day boundaries are inclusive regardless of UTC day", () => {
  const d = fixture();
  const orders = [
    d.orders[0],
    { ...d.orders[0], id: "before", createdAt: "2026-11-27T20:59:59.999Z" },
    { ...d.orders[0], id: "after", createdAt: "2026-11-28T21:00:00.000Z" },
  ];
  assert.deepEqual(
    queryOrders(orders, d.customers, [], {
      from: "2026-11-28",
      to: "2026-11-28",
    }).orders.map((o) => o.id),
    [d.orders[0].id],
  );
});

test("invalid or reversed dates report an actionable error instead of showing unfiltered records", () => {
  const d = fixture();
  for (const query of [
    { from: "2026-02-30" },
    { to: "bad-date" },
    { from: "2026-12-01", to: "2026-11-01" },
  ]) {
    const result = queryOrders(d.orders, d.customers, d.payments, query);
    assert.equal(result.orders.length, 0);
    assert.ok(result.dateError);
  }
});

test("department, status and partial-payment filters compose without changing financial values", () => {
  const d = fixture(),
    o = d.orders[0];
  const result = queryOrders(d.orders, d.customers, d.payments, {
    text: "1048",
    department: o.departmentId,
    status: o.status,
    onlyDue: true,
  });
  assert.equal(result.orders.length, 1);
  assert.equal(result.orders[0].total, o.total);
  assert.equal(
    queryOrders(
      d.orders,
      d.customers,
      [
        {
          id: "fixture",
          orderId: o.id,
          amount: o.total,
          createdAt: o.createdAt,
          createdBy: "fixture",
        },
      ],
      { text: "1048", onlyDue: true },
    ).orders.length,
    0,
  );
});

test("date and number sorting use copies, retain all currencies and never mutate inputs", () => {
  const d = fixture();
  const before = JSON.stringify(d);
  assert.deepEqual(
    queryOrders(d.orders, d.customers, [], {}).orders.map((o) => o.id),
    d.orders.map((o) => o.id),
  );
  const byNumber = queryOrders([...d.orders].reverse(), d.customers, [], {
    sort: "number",
  }).orders;
  assert.equal(byNumber[0].number, 1048);
  const oldest = queryOrders(d.orders, d.customers, [], {
    sort: "oldest",
  }).orders;
  assert.ok(
    Date.parse(oldest[0].createdAt) <= Date.parse(oldest.at(-1)!.createdAt),
  );
  assert.ok(byNumber.some((o) => o.currency === "YER"));
  assert.ok(byNumber.some((o) => o.currency === "USD"));
  assert.equal(JSON.stringify(d), before);
});

test("missing customers and invalid historical dates cannot crash search or reorder valid dates ahead incorrectly", () => {
  const d = fixture(),
    orders = [
      {
        ...d.orders[0],
        id: "invalid",
        createdAt: "invalid",
        customerId: "missing",
      },
      d.orders[0],
    ];
  assert.equal(queryOrders(orders, [], [], {}).orders.length, 2);
  assert.deepEqual(
    queryOrders(orders, [], [], { from: "2026-11-28" }).orders.map((o) => o.id),
    [d.orders[0].id],
  );
  for (const sort of ["newest", "oldest"] as const)
    assert.equal(
      queryOrders(orders, [], [], { sort }).orders.at(-1)!.id,
      "invalid",
    );
});
