import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError } from "../src/lib/v2/exact-money";
import {
  isFeatureEnabled,
  assertFeatureAllowed,
  flagSnapshot,
  refuseOutOfScope,
  FEATURE_GATES,
  OUT_OF_SCOPE_FEATURES,
  type FlagContext,
} from "../src/lib/v2/feature-flags";

const prod = (gates: FlagContext["openGates"] = []): FlagContext => ({
  environment: "production",
  openGates: gates,
});
const dev = (): FlagContext => ({ environment: "development", openGates: [] });

describe("P13 — everything is off by default in production", () => {
  it("blocks financial features with no gates", () => {
    assert.equal(isFeatureEnabled("v2.invoice", prod()), false);
    assert.equal(isFeatureEnabled("v2.purchase", prod()), false);
    assert.equal(isFeatureEnabled("v2.settlement", prod()), false);
    assert.equal(isFeatureEnabled("v2.delivery", prod()), false);
  });

  it("opens financial features with G-PROD", () => {
    assert.equal(isFeatureEnabled("v2.invoice", prod(["G-PROD"])), true);
    assert.equal(isFeatureEnabled("v2.settlement", prod(["G-PROD"])), true);
  });

  it("requires G-LIVE for portal and messaging", () => {
    assert.equal(isFeatureEnabled("v2.portal", prod(["G-PROD"])), false);
    assert.equal(isFeatureEnabled("v2.portal", prod(["G-LIVE"])), true);
    assert.equal(isFeatureEnabled("v2.messaging", prod(["G-LIVE"])), true);
  });

  it("never opens supplier-live without G-SUPPLIER", () => {
    assert.equal(isFeatureEnabled("v2.supplier-live", prod(["G-PROD", "G-LIVE"])), false);
    assert.equal(isFeatureEnabled("v2.supplier-live", prod(["G-SUPPLIER"])), true);
  });

  it("keeps assistant internal-only (no gate) off in production", () => {
    assert.equal(isFeatureEnabled("v2.assistant", prod(["G-PROD", "G-LIVE"])), false);
  });

  it("allows local features in development", () => {
    assert.equal(isFeatureEnabled("v2.invoice", dev()), true);
    assert.equal(isFeatureEnabled("v2.purchase", dev()), true);
  });

  it("still blocks supplier-live in development without its gate", () => {
    assert.equal(isFeatureEnabled("v2.supplier-live", dev()), false);
  });

  it("blocks portal/messaging in development without G-LIVE", () => {
    assert.equal(isFeatureEnabled("v2.portal", dev()), false);
    assert.equal(isFeatureEnabled("v2.messaging", dev()), false);
  });
});

describe("P13 — overrides cannot smuggle a live provider open", () => {
  it("refuses a supplier-live override without G-SUPPLIER", () => {
    const ctx: FlagContext = {
      environment: "production",
      openGates: [],
      overrides: { "v2.supplier-live": true },
    };
    assert.equal(isFeatureEnabled("v2.supplier-live", ctx), false);
  });

  it("honours an explicit override for a gated feature", () => {
    const ctx: FlagContext = {
      environment: "production",
      openGates: [],
      overrides: { "v2.invoice": true },
    };
    assert.equal(isFeatureEnabled("v2.invoice", ctx), true);
  });
});

describe("P13 — guards and documentation snapshot", () => {
  it("assertFeatureAllowed throws a gated error", () => {
    assert.throws(() => assertFeatureAllowed("v2.portal", prod()), MoneyError);
  });

  it("assertFeatureAllowed passes when enabled", () => {
    assert.equal(assertFeatureAllowed("v2.invoice", prod(["G-PROD"])), true);
  });

  it("snapshot lists every feature", () => {
    const snap = flagSnapshot(prod(["G-PROD"]));
    assert.equal(Object.keys(snap).length, Object.keys(FEATURE_GATES).length);
    assert.equal(snap["v2.invoice"], true);
    assert.equal(snap["v2.portal"], false);
  });

  it("refuses out-of-scope features structurally", () => {
    for (const f of OUT_OF_SCOPE_FEATURES) {
      assert.throws(() => refuseOutOfScope(f), MoneyError);
    }
    assert.equal(refuseOutOfScope("v2.invoice"), true);
  });
});
