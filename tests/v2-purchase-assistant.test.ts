import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError } from "../src/lib/v2/exact-money";
import {
  assertAssistantActionAllowed,
  addListItem,
  editListItem,
  removeListItem,
  saveProgress,
  isConfirmedPurchase,
  recordSupplierOrder,
  reconcileCheckout,
  PURCHASE_ASSISTANT_FORBIDDEN_ACTIONS,
  type InternalList,
  type ProgressSnapshot,
} from "../src/lib/v2/purchase-assistant";

const AT = "2026-12-12T10:00:00.000Z";
const list = (): InternalList => ({
  id: "l1",
  customerId: "c1",
  items: [],
  revision: 1,
});
const item = {
  itemId: "i1",
  sku: "SKU-1",
  title: "منتج",
  quantity: 2,
  currency: "SAR" as const,
};

describe("B13 — forbidden assistant actions are refused structurally", () => {
  it("refuses every forbidden action", () => {
    for (const a of PURCHASE_ASSISTANT_FORBIDDEN_ACTIONS) {
      assert.throws(() => assertAssistantActionAllowed(a), MoneyError);
    }
  });

  it("allows the documented internal-list actions", () => {
    assert.equal(assertAssistantActionAllowed("list.add"), true);
    assert.equal(assertAssistantActionAllowed("progress.save"), true);
    assert.equal(assertAssistantActionAllowed("supplier.order.record"), true);
  });

  it("rejects unknown actions", () => {
    assert.throws(
      () => assertAssistantActionAllowed("network.fetch" as never),
      MoneyError,
    );
  });
});

describe("B13 — internal list CRUD without touching any cart", () => {
  it("adds an item and bumps revision", () => {
    const l = addListItem({ list: list(), item });
    assert.equal(l.items.length, 1);
    assert.equal(l.revision, 2);
  });

  it("rejects a duplicate item id", () => {
    const l = addListItem({ list: list(), item });
    assert.throws(() => addListItem({ list: l, item }), MoneyError);
  });

  it("rejects invalid quantity", () => {
    assert.throws(
      () => addListItem({ list: list(), item: { ...item, quantity: 0 } }),
      MoneyError,
    );
  });

  it("rejects a non-numeric price", () => {
    assert.throws(
      () =>
        addListItem({
          list: list(),
          item: { ...item, unitPriceMinor: "1.5" },
        }),
      MoneyError,
    );
  });

  it("edits with the current revision", () => {
    const l = addListItem({ list: list(), item });
    const e = editListItem({
      list: l,
      itemId: "i1",
      patch: { quantity: 5 },
      expectedRevision: 2,
    });
    assert.equal(e.items[0].quantity, 5);
  });

  it("rejects a stale edit revision", () => {
    const l = addListItem({ list: list(), item });
    assert.throws(
      () =>
        editListItem({
          list: l,
          itemId: "i1",
          patch: { quantity: 5 },
          expectedRevision: 1,
        }),
      MoneyError,
    );
  });

  it("removes an item and rejects removing a missing one", () => {
    const l = addListItem({ list: list(), item });
    const r = removeListItem({ list: l, itemId: "i1", expectedRevision: 2 });
    assert.equal(r.items.length, 0);
    assert.throws(
      () => removeListItem({ list: r, itemId: "nope", expectedRevision: 3 }),
      MoneyError,
    );
  });
});

describe("B12 — cart is not a purchase", () => {
  it("cart-populated is not a confirmed purchase", () => {
    assert.equal(isConfirmedPurchase("cart-populated"), false);
  });

  it("checkout-unknown is not a confirmed purchase", () => {
    assert.equal(isConfirmedPurchase("checkout-unknown"), false);
  });

  it("only order-confirmed counts as a purchase", () => {
    assert.equal(isConfirmedPurchase("order-confirmed"), true);
  });

  it("refuses to record a supplier order unless confirmed", () => {
    const l = addListItem({ list: list(), item });
    const snap: ProgressSnapshot = {
      listId: "l1",
      state: "cart-populated",
      lastConfirmedStep: "added-to-cart",
      savedAt: AT,
    };
    assert.throws(
      () =>
        recordSupplierOrder({
          list: l,
          snapshot: snap,
          supplierOrderRef: "ORD-1",
          at: AT,
        }),
      MoneyError,
    );
  });

  it("records a supplier order once confirmed", () => {
    const l = addListItem({ list: list(), item });
    const snap: ProgressSnapshot = {
      listId: "l1",
      state: "order-confirmed",
      lastConfirmedStep: "order-confirmed",
      savedAt: AT,
    };
    const r = recordSupplierOrder({
      list: l,
      snapshot: snap,
      supplierOrderRef: "ORD-1",
      at: AT,
    });
    assert.equal(r.supplierOrderRef, "ORD-1");
    assert.equal(r.itemCount, 1);
  });
});

describe("B12 — progress survives browser close", () => {
  it("saves and restores a progress snapshot", () => {
    const base: ProgressSnapshot = {
      listId: "l1",
      state: "not-started",
      lastConfirmedStep: "start",
      savedAt: AT,
    };
    const saved = saveProgress({
      snapshot: base,
      state: "cart-populated",
      lastConfirmedStep: "added-to-cart",
      at: AT,
    });
    assert.equal(saved.state, "cart-populated");
    assert.equal(saved.lastConfirmedStep, "added-to-cart");
  });

  it("rejects an empty step", () => {
    const base: ProgressSnapshot = {
      listId: "l1",
      state: "not-started",
      lastConfirmedStep: "x",
      savedAt: AT,
    };
    assert.throws(
      () =>
        saveProgress({
          snapshot: base,
          state: "cart-populated",
          lastConfirmedStep: "",
          at: AT,
        }),
      MoneyError,
    );
  });
});

describe("B12 — checkout reconciliation never claims an unknown purchase", () => {
  it("marks a matching state as reconciled", () => {
    const r = reconcileCheckout({
      claimedState: "order-confirmed",
      observedState: "order-confirmed",
    });
    assert.equal(r.reconciled, true);
    assert.equal(r.requiresManualReview, false);
  });

  it("downgrades a mismatch to unknown and requires review", () => {
    const r = reconcileCheckout({
      claimedState: "order-confirmed",
      observedState: "cart-populated",
    });
    assert.equal(r.reconciled, false);
    assert.equal(r.finalState, "checkout-unknown");
    assert.equal(r.requiresManualReview, true);
  });
});

describe("P08 extension contract — pairing and payload limits", () => {
  it("creates a short-lived single-scope grant", async () => {
    const { createPairingGrant, assertGrantValid, PAIRING_PERMISSION_SCOPE } =
      await import("../src/lib/v2/extension-contract");
    const g = createPairingGrant({
      deviceId: "dev-1",
      grantId: "grant-1",
      nowMs: 1000,
      scope: PAIRING_PERMISSION_SCOPE,
    });
    assert.equal(g.expiresAt - g.issuedAt, 300000);
    assert.equal(assertGrantValid(g, 2000), true);
  });

  it("rejects an expired grant", async () => {
    const { createPairingGrant, assertGrantValid, PAIRING_PERMISSION_SCOPE } =
      await import("../src/lib/v2/extension-contract");
    const g = createPairingGrant({
      deviceId: "dev-1",
      grantId: "grant-1",
      nowMs: 1000,
      scope: PAIRING_PERMISSION_SCOPE,
    });
    assert.throws(() => assertGrantValid(g, g.expiresAt), MoneyError);
  });

  it("rejects a wrong scope", async () => {
    const { createPairingGrant } = await import("../src/lib/v2/extension-contract");
    assert.throws(
      () =>
        createPairingGrant({
          deviceId: "d",
          grantId: "g",
          nowMs: 1,
          scope: "admin",
        }),
      MoneyError,
    );
  });

  it("accepts only whitelisted payload fields", async () => {
    const { validateExtensionPayload } = await import(
      "../src/lib/v2/extension-contract"
    );
    const r = validateExtensionPayload({ sku: "S1", quantity: 2 });
    assert.equal(r.fields.sku, "S1");
  });

  it("refuses cookie/token/card fields outright", async () => {
    const { validateExtensionPayload } = await import(
      "../src/lib/v2/extension-contract"
    );
    for (const bad of ["cookie", "token", "cardNumber", "dom", "screenshot"]) {
      assert.throws(
        () => validateExtensionPayload({ sku: "S1", [bad]: "x" }),
        MoneyError,
      );
    }
  });

  it("refuses unexpected fields", async () => {
    const { validateExtensionPayload } = await import(
      "../src/lib/v2/extension-contract"
    );
    assert.throws(() => validateExtensionPayload({ sku: "S1", extra: "x" }), MoneyError);
  });
});
