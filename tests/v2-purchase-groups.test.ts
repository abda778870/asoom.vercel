import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError } from "../src/lib/v2/exact-money";
import {
  assertPurchaseAllowed,
  createReservation,
  adjustReservation,
  purchaseQuantity,
  releaseReservation,
  assertAllocationBalanced,
  PAYMENT_EXCEPTION_PERMISSION,
  type PurchaseGroup,
} from "../src/lib/v2/purchase-groups";

const AT = "2026-12-12T10:00:00.000Z";
const authorizer = {
  userId: "owner",
  permissions: [PAYMENT_EXCEPTION_PERMISSION],
};
const staff = { userId: "staff", permissions: [] };

const group = (over: Partial<PurchaseGroup> = {}): PurchaseGroup => ({
  id: "g1",
  customerId: "c1",
  paymentStatus: "unpaid",
  operationKey: "op-1",
  createdAt: AT,
  ...over,
});

describe("B10 — purchase only after complete payment or authorized exception", () => {
  it("blocks purchase when unpaid", () => {
    assert.throws(() => assertPurchaseAllowed(group(), staff), MoneyError);
  });

  it("blocks purchase on partial payment", () => {
    assert.throws(
      () => assertPurchaseAllowed(group({ paymentStatus: "partial" }), staff),
      MoneyError,
    );
  });

  it("allows purchase when fully paid", () => {
    assert.equal(
      assertPurchaseAllowed(group({ paymentStatus: "paid" }), staff),
      true,
    );
  });

  it("allows an authorized exception with reason and approver", () => {
    const g = group({
      paymentStatus: "exception-approved",
      paymentException: {
        approvedBy: "owner",
        reason: "عميل موثوق معتمد من المالك للشراء مقدماً",
        at: AT,
      },
    });
    assert.equal(assertPurchaseAllowed(g, authorizer), true);
  });

  it("rejects an exception approved by someone else", () => {
    const g = group({
      paymentStatus: "exception-approved",
      paymentException: {
        approvedBy: "other",
        reason: "سبب موثق بما يكفي هنا",
        at: AT,
      },
    });
    assert.throws(() => assertPurchaseAllowed(g, authorizer), MoneyError);
  });

  it("rejects an exception without permission", () => {
    const g = group({
      paymentStatus: "exception-approved",
      paymentException: {
        approvedBy: "staff",
        reason: "سبب موثق بما يكفي هنا",
        at: AT,
      },
    });
    assert.throws(() => assertPurchaseAllowed(g, staff), MoneyError);
  });

  it("rejects an exception with a too-short reason", () => {
    const g = group({
      paymentStatus: "exception-approved",
      paymentException: { approvedBy: "owner", reason: "قصير", at: AT },
    });
    assert.throws(() => assertPurchaseAllowed(g, authorizer), MoneyError);
  });

  it("rejects a forged paid+exception combination", () => {
    const g = group({
      paymentStatus: "paid",
      paymentException: { approvedBy: "owner", reason: "سبب موثق كافٍ", at: AT },
    });
    assert.throws(() => assertPurchaseAllowed(g, authorizer), MoneyError);
  });
});

describe("B11 — reservation ownership and quantity control", () => {
  it("rejects mixed ownership between group and reservation", () => {
    assert.throws(
      () =>
        createReservation({
          id: "r1",
          group: group(),
          customerId: "someone-else",
          sku: "SKU-1",
          reservedQuantity: 1,
          at: AT,
        }),
      MoneyError,
    );
  });

  it("creates a valid reservation", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 5,
      at: AT,
    });
    assert.equal(r.state, "reserved");
    assert.equal(r.purchasedQuantity, 0);
  });

  it("adjusts a reservation only with the current revision", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 5,
      at: AT,
    });
    assert.throws(
      () => adjustReservation({ reservation: r, expectedRevision: 99, newQuantity: 3 }),
      MoneyError,
    );
    const r2 = adjustReservation({ reservation: r, expectedRevision: 1, newQuantity: 3 });
    assert.equal(r2.reservedQuantity, 3);
    assert.equal(r2.revision, 2);
  });

  it("purchases partial quantity and keeps state reserved", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 5,
      at: AT,
    });
    const r2 = purchaseQuantity({ reservation: r, quantity: 2, expectedRevision: 1 });
    assert.equal(r2.purchasedQuantity, 2);
    assert.equal(r2.state, "reserved");
  });

  it("purchases full quantity and closes the reservation", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 2,
      at: AT,
    });
    const r2 = purchaseQuantity({ reservation: r, quantity: 2, expectedRevision: 1 });
    assert.equal(r2.state, "purchased");
  });

  it("prevents re-purchasing beyond the reservation", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 2,
      at: AT,
    });
    assert.throws(
      () => purchaseQuantity({ reservation: r, quantity: 3, expectedRevision: 1 }),
      MoneyError,
    );
  });

  it("prevents purchasing a purchased reservation again", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 2,
      at: AT,
    });
    const done = purchaseQuantity({ reservation: r, quantity: 2, expectedRevision: 1 });
    assert.throws(
      () => purchaseQuantity({ reservation: done, quantity: 1, expectedRevision: 2 }),
      MoneyError,
    );
  });

  it("refuses to release a purchased reservation", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 2,
      at: AT,
    });
    const done = purchaseQuantity({ reservation: r, quantity: 2, expectedRevision: 1 });
    assert.throws(
      () => releaseReservation({ reservation: done, expectedRevision: 2 }),
      MoneyError,
    );
  });

  it("refuses to release a partially purchased reservation", () => {
    const r = createReservation({
      id: "r1",
      group: group(),
      customerId: "c1",
      sku: "SKU-1",
      reservedQuantity: 5,
      at: AT,
    });
    const part = purchaseQuantity({ reservation: r, quantity: 2, expectedRevision: 1 });
    assert.throws(
      () => releaseReservation({ reservation: part, expectedRevision: 2 }),
      MoneyError,
    );
  });
});

describe("B11 — allocation balance and no double allocation", () => {
  it("accepts a balanced allocation", () => {
    assert.equal(
      assertAllocationBalanced({
        reservedQuantity: 10,
        allocated: [
          { reservationId: "a", quantity: 4 },
          { reservationId: "b", quantity: 5 },
        ],
      }),
      true,
    );
  });

  it("rejects allocation exceeding reserved", () => {
    assert.throws(
      () =>
        assertAllocationBalanced({
          reservedQuantity: 5,
          allocated: [
            { reservationId: "a", quantity: 4 },
            { reservationId: "b", quantity: 4 },
          ],
        }),
      MoneyError,
    );
  });

  it("rejects double allocation of the same reservation", () => {
    assert.throws(
      () =>
        assertAllocationBalanced({
          reservedQuantity: 10,
          allocated: [
            { reservationId: "a", quantity: 4 },
            { reservationId: "a", quantity: 2 },
          ],
        }),
      MoneyError,
    );
  });
});
