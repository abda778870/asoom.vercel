import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError } from "../src/lib/v2/exact-money";
import {
  assertParcelQuantities,
  advanceParcelStage,
  createScanLedger,
  scan,
  recordDelivery,
  recognizedForParcel,
  cancelDelivery,
  type Parcel,
} from "../src/lib/v2/delivery";

const AT = "2026-12-12T10:00:00.000Z";
const parcel = (over: Partial<Parcel> = {}): Parcel => ({
  id: "p1",
  orderId: "o1",
  quantity: 10,
  stage: "received",
  deliveredQuantity: 0,
  damagedQuantity: 0,
  missingQuantity: 0,
  ...over,
});

describe("B02 — parcel quantities and stages", () => {
  it("accepts parcels within the ordered quantity", () => {
    assert.equal(
      assertParcelQuantities({
        orderedQuantity: 10,
        parcels: [
          { id: "a", quantity: 4 },
          { id: "b", quantity: 6 },
        ],
      }),
      true,
    );
  });

  it("rejects parcels exceeding the ordered quantity", () => {
    assert.throws(
      () =>
        assertParcelQuantities({
          orderedQuantity: 10,
          parcels: [
            { id: "a", quantity: 6 },
            { id: "b", quantity: 6 },
          ],
        }),
      MoneyError,
    );
  });

  it("rejects duplicate parcel ids", () => {
    assert.throws(
      () =>
        assertParcelQuantities({
          orderedQuantity: 10,
          parcels: [
            { id: "a", quantity: 4 },
            { id: "a", quantity: 4 },
          ],
        }),
      MoneyError,
    );
  });

  it("advances stages strictly in order", () => {
    const p = advanceParcelStage(parcel(), "preparing");
    assert.equal(p.stage, "preparing");
    assert.throws(() => advanceParcelStage(parcel(), "delivered"), MoneyError);
  });
});

describe("B18 — QR scan rejects fake and double scans", () => {
  const build = () =>
    createScanLedger([
      { token: "t1", parcelId: "p1" },
      { token: "t2", parcelId: "p2" },
    ]);

  it("accepts a valid token and records staff and time", () => {
    const r = scan(build(), { token: "t1", staffId: "staff", at: AT });
    assert.equal(r.parcelId, "p1");
    assert.equal(r.staffId, "staff");
    assert.equal(r.at, AT);
  });

  it("rejects a fake token", () => {
    assert.throws(
      () => scan(build(), { token: "fake", staffId: "staff", at: AT }),
      MoneyError,
    );
  });

  it("rejects a double scan", () => {
    const l = build();
    scan(l, { token: "t1", staffId: "staff", at: AT });
    assert.throws(
      () => scan(l, { token: "t1", staffId: "staff", at: AT }),
      MoneyError,
    );
  });

  it("rejects a token scanned against a different parcel", () => {
    assert.throws(
      () => scan(build(), { token: "t1", staffId: "staff", at: AT, parcelId: "p2" }),
      MoneyError,
    );
  });

  it("requires a staff id", () => {
    assert.throws(
      () => scan(build(), { token: "t1", staffId: "", at: AT }),
      MoneyError,
    );
  });

  it("rejects duplicate tokens in the ledger definition", () => {
    assert.throws(
      () =>
        createScanLedger([
          { token: "x", parcelId: "a" },
          { token: "x", parcelId: "b" },
        ]),
      MoneyError,
    );
  });
});

describe("B18 — partial, damaged and missing deliveries", () => {
  it("records a partial delivery", () => {
    const p = recordDelivery({
      parcel: parcel(),
      deliveredQuantity: 4,
      damagedQuantity: 0,
      missingQuantity: 0,
    });
    assert.equal(p.deliveredQuantity, 4);
  });

  it("records damaged and missing units", () => {
    const p = recordDelivery({
      parcel: parcel(),
      deliveredQuantity: 6,
      damagedQuantity: 2,
      missingQuantity: 2,
    });
    assert.equal(p.deliveredQuantity, 6);
    assert.equal(p.damagedQuantity, 2);
    assert.equal(p.missingQuantity, 2);
  });

  it("rejects delivery exceeding the parcel quantity", () => {
    assert.throws(
      () =>
        recordDelivery({
          parcel: parcel(),
          deliveredQuantity: 11,
          damagedQuantity: 0,
          missingQuantity: 0,
        }),
      MoneyError,
    );
  });

  it("rejects accounting for more than the parcel over several calls", () => {
    const first = recordDelivery({
      parcel: parcel(),
      deliveredQuantity: 8,
      damagedQuantity: 0,
      missingQuantity: 0,
    });
    assert.throws(
      () =>
        recordDelivery({
          parcel: first,
          deliveredQuantity: 3,
          damagedQuantity: 0,
          missingQuantity: 0,
        }),
      MoneyError,
    );
  });

  it("rejects a negative quantity", () => {
    assert.throws(
      () =>
        recordDelivery({
          parcel: parcel(),
          deliveredQuantity: -1,
          damagedQuantity: 0,
          missingQuantity: 0,
        }),
      MoneyError,
    );
  });
});

describe("FIN-RECOGNITION — only delivered quantity is recognized", () => {
  it("recognizes only delivered units, not damaged or missing", () => {
    const p = recordDelivery({
      parcel: parcel(),
      deliveredQuantity: 6,
      damagedQuantity: 2,
      missingQuantity: 2,
    });
    const r = recognizedForParcel({ netUnitPriceMinor: "1800", parcel: p });
    assert.equal(r.recognizedQuantity, 6);
    assert.equal(r.recognizedMinor, "10800");
    assert.equal(r.pendingQuantity, 4);
  });

  it("recognizes nothing for an undelivered parcel", () => {
    const r = recognizedForParcel({ netUnitPriceMinor: "1800", parcel: parcel() });
    assert.equal(r.recognizedMinor, "0");
  });
});

describe("B18 — cancellation is a documented correction, not a reopen", () => {
  it("reverses delivered quantity with a reason", () => {
    const p = recordDelivery({
      parcel: parcel(),
      deliveredQuantity: 5,
      damagedQuantity: 0,
      missingQuantity: 0,
    });
    const r = cancelDelivery({
      parcel: p,
      quantityToReverse: 2,
      reason: "تصحيح خطأ فرز موثق من المشرف",
      at: AT,
    });
    assert.equal(r.parcel.deliveredQuantity, 3);
    assert.equal(r.correction.quantity, 2);
  });

  it("rejects a reversal without a proper reason", () => {
    const p = recordDelivery({
      parcel: parcel(),
      deliveredQuantity: 5,
      damagedQuantity: 0,
      missingQuantity: 0,
    });
    assert.throws(
      () =>
        cancelDelivery({
          parcel: p,
          quantityToReverse: 2,
          reason: "خطأ",
          at: AT,
        }),
      MoneyError,
    );
  });

  it("rejects reversing more than delivered", () => {
    const p = recordDelivery({
      parcel: parcel(),
      deliveredQuantity: 2,
      damagedQuantity: 0,
      missingQuantity: 0,
    });
    assert.throws(
      () =>
        cancelDelivery({
          parcel: p,
          quantityToReverse: 3,
          reason: "تصحيح خطأ فرز موثق من المشرف",
          at: AT,
        }),
      MoneyError,
    );
  });
});
