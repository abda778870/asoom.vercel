import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError } from "../src/lib/v2/exact-money";
import {
  createBackup,
  verifyBackup,
  assertSourceSwitchAllowed,
  reconcileRestore,
  buildSourceMap,
  BACKUP_FORMAT_VERSION,
  type SourceMapEntry,
} from "../src/lib/v2/backup-restore";

const AT = "2026-12-12T10:00:00.000Z";
const H = "a".repeat(64);

describe("B25 — backup integrity", () => {
  it("creates a verifiable backup", () => {
    const b = createBackup({
      createdAt: AT,
      legacyPreserved: true,
      sections: [
        { name: "orders", rows: [{ id: "o1" }, { id: "o2" }] },
        { name: "payments", rows: [{ id: "p1" }] },
      ],
    });
    assert.equal(b.manifest.format, BACKUP_FORMAT_VERSION);
    assert.equal(b.manifest.sections.length, 2);
    const v = verifyBackup({ manifest: b.manifest, payload: b.payload });
    assert.equal(v.valid, true, v.problems.join(","));
  });

  it("detects a tampered payload", () => {
    const b = createBackup({
      createdAt: AT,
      legacyPreserved: true,
      sections: [{ name: "orders", rows: [{ id: "o1" }] }],
    });
    const tampered = b.payload.replace("o1", "o9");
    const v = verifyBackup({ manifest: b.manifest, payload: tampered });
    assert.equal(v.valid, false);
    assert.ok(v.problems.includes("CONTENT_HASH_MISMATCH"));
  });

  it("flags a backup that did not preserve legacy data", () => {
    const b = createBackup({
      createdAt: AT,
      legacyPreserved: false,
      sections: [{ name: "orders", rows: [] }],
    });
    const v = verifyBackup({ manifest: b.manifest, payload: b.payload });
    assert.equal(v.valid, false);
    assert.ok(v.problems.includes("LEGACY_NOT_PRESERVED"));
  });

  it("rejects duplicate section names", () => {
    assert.throws(
      () =>
        createBackup({
          createdAt: AT,
          legacyPreserved: true,
          sections: [
            { name: "x", rows: [] },
            { name: "x", rows: [] },
          ],
        }),
      MoneyError,
    );
  });

  it("rejects an invalid timestamp", () => {
    assert.throws(
      () =>
        createBackup({
          createdAt: "nope",
          legacyPreserved: true,
          sections: [{ name: "x", rows: [] }],
        }),
      MoneyError,
    );
  });
});

describe("B25 — no silent revert to JSON after new V2 operations", () => {
  it("blocks revert with new operations and no reconciliation", () => {
    assert.throws(
      () =>
        assertSourceSwitchAllowed({
          current: "v2",
          target: "legacy-json",
          v2OperationsSinceSwitch: 5,
          reconciliation: null,
        }),
      MoneyError,
    );
  });

  it("allows revert with a documented reconciliation", () => {
    assert.equal(
      assertSourceSwitchAllowed({
        current: "v2",
        target: "legacy-json",
        v2OperationsSinceSwitch: 5,
        reconciliation: {
          by: "owner",
          at: AT,
          note: "تمت مصالحة جميع الفروق مع المالك",
        },
      }),
      true,
    );
  });

  it("allows revert when there are no new operations", () => {
    assert.equal(
      assertSourceSwitchAllowed({
        current: "v2",
        target: "legacy-json",
        v2OperationsSinceSwitch: 0,
        reconciliation: null,
      }),
      true,
    );
  });

  it("rejects a reconciliation note that is too short", () => {
    assert.throws(
      () =>
        assertSourceSwitchAllowed({
          current: "v2",
          target: "legacy-json",
          v2OperationsSinceSwitch: 1,
          reconciliation: { by: "owner", at: AT, note: "تم" },
        }),
      MoneyError,
    );
  });
});

describe("B25 — restore reconciliation", () => {
  it("confirms a matching restore", () => {
    const r = reconcileRestore({
      before: { orders: 10, paymentsTotalMinor: "50000" },
      after: { orders: 10, paymentsTotalMinor: "50000" },
    });
    assert.equal(r.reconciled, true);
  });

  it("detects an order-count mismatch", () => {
    const r = reconcileRestore({
      before: { orders: 10, paymentsTotalMinor: "50000" },
      after: { orders: 9, paymentsTotalMinor: "50000" },
    });
    assert.equal(r.reconciled, false);
    assert.ok(r.problems.includes("ORDER_COUNT_MISMATCH"));
  });

  it("detects a payments-total mismatch", () => {
    const r = reconcileRestore({
      before: { orders: 10, paymentsTotalMinor: "50000" },
      after: { orders: 10, paymentsTotalMinor: "49900" },
    });
    assert.equal(r.reconciled, false);
    assert.ok(r.problems.includes("PAYMENTS_TOTAL_MISMATCH"));
  });
});

describe("B01 — source map traces every order", () => {
  const entry = (over: Partial<SourceMapEntry> = {}): SourceMapEntry => ({
    orderId: "o1",
    source: "legacy-json",
    sourceHash: H,
    mappedAt: AT,
    lineKeys: ["l1", "l2"],
    ...over,
  });

  it("builds an index by order", () => {
    const m = buildSourceMap([entry(), entry({ orderId: "o2", source: "v2" })]);
    assert.equal(m.byOrder.size, 2);
    assert.equal(m.byOrder.get("o2")?.source, "v2");
  });

  it("rejects duplicate order entries", () => {
    assert.throws(() => buildSourceMap([entry(), entry()]), MoneyError);
  });

  it("rejects an invalid source hash", () => {
    assert.throws(
      () => buildSourceMap([entry({ sourceHash: "short" })]),
      MoneyError,
    );
  });

  it("rejects duplicate line keys within an entry", () => {
    assert.throws(
      () => buildSourceMap([entry({ lineKeys: ["l1", "l1"] })]),
      MoneyError,
    );
  });
});
