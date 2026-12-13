import test from "node:test";
import assert from "node:assert/strict";
import { createSalesFixture } from "./fixtures/sales";
import { newFlow } from "../src/lib/operations/service";
import type { State } from "../src/lib/operations/store";
import { purchaseOverview } from "../src/lib/operations/purchase-overview";
import { exactVariantKey, variantFromDetails } from "../src/lib/intake/variant";

test("purchase projection groups exact variants across customers without merging ownership or payments", () => {
  const data = createSalesFixture(),
    profile = data.profiles[0],
    base = data.orders[0];
  data.orders = [0, 1, 2].map((n) => ({
    ...base,
    id: "purchase-order-" + n,
    customerId: "purchase-customer-" + n,
    number: n + 1,
    quantity: 2,
    total: 100,
    pricingMode: "per_item" as const,
    items: [
      {
        name: "فستان",
        details: `المقاس: ${n === 2 ? "XL" : "M"} · اللون: أسود · https://ar.shein.com/Dress-p-123456.html`,
        quantity: 2,
        unitPrice: 50,
      },
    ],
  }));
  data.customers = data.orders.map((o, n) => ({
    id: o.customerId,
    name: "عميلة " + n,
    phone: "",
    city: "",
    tag: "trusted" as const,
  }));
  data.payments = data.orders.map((o, n) => ({
    id: "paid-" + n,
    orderId: o.id,
    amount: n === 1 ? 50 : 100,
    createdAt: new Date().toISOString(),
    createdBy: profile.id,
  }));
  const state: State = {
    revision: 1,
    data,
    flows: Object.fromEntries(data.orders.map((o) => [o.id, newFlow(o)])),
    grants: [],
  };
  Object.values(state.flows).forEach((f) => (f.approved = true));
  const before = JSON.stringify(state),
    result = purchaseOverview(state, profile);
  assert.equal(result.groups.length, 2);
  const m = result.groups.find((g) => g.size === "M")!;
  assert.equal(m.owners.length, 2);
  assert.equal(m.owners[0].eligible, true);
  assert.equal(m.owners[0].approvedSaleNet, "100.00 SAR");
  assert.equal(m.owners[0].referencePrice, "غير مسجل");
  assert.equal(m.owners[1].eligible, false);
  assert.equal(m.owners[1].blockedReason, "الدفع غير مكتمل");
  assert.notEqual(m.owners[0].customerId, m.owners[1].customerId);
  assert.equal(JSON.stringify(state), before, "overview is read-only");
  assert.throws(
    () =>
      purchaseOverview(state, {
        ...profile,
        role: "staff",
        permissions: {
          add: false,
          payment: false,
          profit: false,
          delete: false,
        },
      }),
    /FORBIDDEN/,
  );
});
test("incomplete/ambiguous variant identity never auto-merges similar names or SKU from unknown suppliers", () => {
  assert.equal(
    exactVariantKey({ sku: "123", size: "M", color: "Black" }, "SAR"),
    null,
  );
  assert.equal(
    exactVariantKey(
      { url: "https://shein.com/item-p-123.html", size: "M" },
      "SAR",
    ),
    null,
  );
  const a = exactVariantKey(
    { url: "https://ar.shein.com/item-p-123.html", size: "M", color: "Black" },
    "SAR",
  );
  const b = exactVariantKey(
    { url: "https://us.shein.com/item-p-123.html", size: "M", color: "Black" },
    "SAR",
  );
  assert.equal(a, b);
  assert.notEqual(
    a,
    exactVariantKey(
      { url: "https://shein.com/item-p-123.html", size: "M", color: "Black" },
      "USD",
    ),
  );
  assert.equal(
    variantFromDetails("المقاس: M · المقاس: L · اللون: أسود").size,
    "",
  );
});
