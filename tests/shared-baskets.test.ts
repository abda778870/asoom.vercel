import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium, devices } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";
import {
  sharedCart,
  cartLineKey,
  cartKey,
} from "../src/lib/intake/shared-cart";
import { shoppingList } from "../src/lib/operations/purchase-journey";
import { createSalesFixture } from "./fixtures/sales";
import { newFlow } from "../src/lib/operations/service";
import type { State } from "../src/lib/operations/store";
const first = "https://onelink.shein.com/64/share1?shc=2_demoA";
const second = "https://onelink.shein.com/64/share2?shc=2_demoB";
test("shared baskets: isolate product URLs, reject lookalikes, preserve variants", () => {
  for (const bad of [
    first.replace("https", "http"),
    first.replace(".com/", ".com.example/"),
    first + "&shc=other",
    first.replace("onelink", "user@onelink"),
    "https://ar.shein.com/p-p-123.html",
  ])
    assert.equal(sharedCart(bad), "");
  assert.equal(
    cartKey(first),
    cartKey("https://m.shein.com/ar/cart/share/landing?shc=2_demoA"),
  );
  const a = { cartUrl: first, name: "قميص", size: "M", color: "أسود" };
  assert.notEqual(cartLineKey(a), cartLineKey({ ...a, color: "أزرق" }));
  assert.notEqual(cartLineKey(a), cartLineKey({ ...a, size: "L" }));
  assert.equal(cartLineKey(a), cartLineKey({ ...a, name: " قميص " }));
});
function fixture() {
  const data = createSalesFixture(),
    actor = data.profiles[0],
    base = data.orders[0];
  data.orders = [0, 1, 2, 3].map((i) => ({
    ...base,
    id: "order" + i,
    customerId: "c" + i,
    number: i + 1,
    total: 100,
    quantity: 2,
    pricingMode: "per_item" as const,
    items: [
      {
        name: "فستان",
        quantity: 2,
        unitPrice: 50,
        details:
          "المقاس: " +
          (i === 1 ? "XL" : "M") +
          " · اللون: أسود · https://ar.shein.com/Dress-p-123456.html",
      },
    ],
  }));
  data.customers = data.orders.map((o, i) => ({
    id: o.customerId,
    name: "عميلة " + i,
    phone: "",
    city: "",
    tag: "trusted" as const,
  }));
  data.payments = data.orders.map((o, i) => ({
    id: "payment" + i,
    orderId: o.id,
    amount: i === 2 ? 40 : 100,
    createdAt: new Date().toISOString(),
    createdBy: actor.id,
  }));
  const state: State = {
    data,
    revision: 1,
    grants: [],
    flows: Object.fromEntries(data.orders.map((o) => [o.id, newFlow(o)])),
  };
  Object.values(state.flows).forEach((f, i) => {
    f.approved = true;
    if (i < 3)
      f.sharedCarts = { [f.lines[0].lineId]: i === 1 ? second : first };
  });
  return { state, actor };
}
function sample() {
  const { state, actor } = fixture();
  const get = () => {
    const r = shoppingList(state, actor);
    if (!("sharedBaskets" in r)) throw Error("missing");
    return r;
  };
  assert.deepEqual(
    get().sharedBaskets.map((x) => x.count),
    [2],
  );
  state.data.payments[2].amount = 100;
  const result = get();
  assert.deepEqual(
    result.sharedBaskets.map((x) => x.count),
    [4, 2],
  );
  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[0].owners.length, 3);
  state.purchaseJourneys = {
    [actor.id]: {
      at: "",
      currentId: "",
      visited: {},
      version: 1,
      cart: { [result.sharedBaskets[0].lines[0]]: "added" },
    },
  };
  assert.deepEqual(
    get().sharedBaskets.map((x) => x.count),
    [2],
  );
  return result;
}
test(
  "multi-customer shared basket payment gates, manual tracking and responsive purchase links",
  { timeout: 60000 },
  async () => {
    const result = sample();
    const js = (
      await build({
        stdin: {
          contents: `import React from "react";import {createRoot} from "react-dom/client";import PurchaseCenter from "./src/components/purchase-center";createRoot(document.getElementById("app")).render(<PurchaseCenter production={false} data={{orders:[]}} query="" filter="eligible" />)`,
          loader: "tsx",
          resolveDir: process.cwd(),
        },
        write: false,
        bundle: true,
        jsx: "automatic",
        platform: "browser",
      })
    ).outputFiles[0].text;
    const b = await chromium.launch((await offlineBrowserOptions()).options);
    try {
      for (const device of [
        "Pixel 7",
        "iPhone 13",
        "iPad Pro 11",
        "Desktop Chrome",
      ]) {
        const c = await b.newContext({ ...devices[device] });
        const p = await c.newPage();
        p.setDefaultTimeout(6000);
        let openedOnce = false,
          confirmed = false;
        await c.route("**/*", (r) => {
          const url = r.request().url();
          if (url.endsWith("/workspace"))
            return r.fulfill({ json: { csrf: "mock" } });
          if (url.endsWith("/purchase-basket")) {
            const body = r.request().postDataJSON();
            assert.equal(body.id, result.sharedBaskets[0].id);
            if (body.action === "open") {
              openedOnce = true;
              return r.fulfill({ json: { url: first } });
            }
            if (body.action === "confirm") {
              confirmed = true;
              return r.fulfill({ json: { status: "added" } });
            }
          }
          if (url === first || url === second)
            return r.fulfill({ body: "isolated", contentType: "text/html" });
          if (url === "https://local.invalid/api/operations/purchase-overview")
            return r.fulfill({
              json: {
                ...result,
                sharedBaskets: result.sharedBaskets.map((x, i) =>
                  i || !openedOnce
                    ? x
                    : {
                        ...x,
                        status: confirmed ? "added" : "held",
                        canConfirm: !confirmed,
                      },
                ),
              },
            });
          if (url === "https://local.invalid/")
            return r.fulfill({
              contentType: "text/html",
              body:
                '<meta charset=utf-8><meta name="viewport" content="width=device-width"><style>*{box-sizing:border-box}' +
                readFileSync("src/app/operations.css", "utf8") +
                '</style><main dir="rtl" id="app"></main>',
            });
          return r.abort();
        });
        await p.goto("https://local.invalid/");
        await p.addScriptTag({ content: js });
        const links = p.getByRole("button", { name: "فتح السلة المشتركة" });
        await links.nth(1).waitFor();
        assert.equal(await links.count(), 2);

        await p.locator(".shared-basket summary").first().click();
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          device,
        );
        const opened = c.waitForEvent("page", { timeout: 6000 });
        await links.first().click();
        const next = await opened;
        await next.waitForURL(first);
        await next.close();
        p.once("dialog", (dialog) => void dialog.accept());
        await p.getByText("تأكيد إضافة الكل", { exact: true }).click();
        await p.getByText(/تم تأكيد الإضافة إلى شي إن/).waitFor();
        assert.equal(await links.count(), 1);
        await c.close();
      }
    } finally {
      await b.close();
    }
  },
);
