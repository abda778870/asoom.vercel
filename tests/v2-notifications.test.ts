import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyError } from "../src/lib/v2/exact-money";
import {
  Outbox,
  createOutboxEvent,
  MAX_ATTEMPTS,
  assertRetryDoesNotReapplyMoney,
  paymentSummaryLine,
  buildWhatsAppShare,
  assertNoDeliveryClaim,
  WHATSAPP_AUTO_SEND_FORBIDDEN,
} from "../src/lib/v2/notifications";

const ev = (key = "k1") =>
  createOutboxEvent({
    id: "e1",
    type: "payment.approved",
    dedupeKey: key,
    payload: { amount: 100 },
  });

describe("B19 — outbox deduplicates events", () => {
  it("adds an event once and rejects a duplicate dedupe key", () => {
    const o = new Outbox();
    assert.equal(o.enqueue(ev()).added, true);
    assert.equal(o.enqueue(ev()).added, false);
    assert.equal(o.all().length, 1);
  });

  it("marks a successful attempt as sent", () => {
    const o = new Outbox();
    o.enqueue(ev());
    const r = o.attempt("k1", { ok: true });
    assert.equal(r.state, "sent");
    assert.equal(r.attempts, 1);
  });

  it("retries on failure and surfaces the error", () => {
    const o = new Outbox();
    o.enqueue(ev());
    const r = o.attempt("k1", { ok: false, error: "network timeout" });
    assert.equal(r.state, "pending");
    assert.equal(r.attempts, 1);
    assert.equal(r.lastError, "network timeout");
  });

  it(`fails permanently after ${MAX_ATTEMPTS} attempts`, () => {
    const o = new Outbox();
    o.enqueue(ev());
    let last;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      last = o.attempt("k1", { ok: false, error: "boom" });
    }
    assert.equal(last?.state, "failed");
    assert.equal(last?.attempts, MAX_ATTEMPTS);
  });

  it("does not re-send an already sent event", () => {
    const o = new Outbox();
    o.enqueue(ev());
    o.attempt("k1", { ok: true });
    const second = o.attempt("k1", { ok: true });
    assert.equal(second.attempts, 1);
  });

  it("rejects an invalid dedupe key", () => {
    assert.throws(
      () => createOutboxEvent({ id: "e", type: "t", dedupeKey: "", payload: {} }),
      MoneyError,
    );
  });
});

describe("B19 — retries never re-apply money", () => {
  it("allows a single money effect", () => {
    assert.equal(
      assertRetryDoesNotReapplyMoney({
        event: ev(),
        moneyEffectsApplied: ["payment.approved:k1"],
      }),
      true,
    );
  });

  it("detects a duplicated money effect", () => {
    assert.throws(
      () =>
        assertRetryDoesNotReapplyMoney({
          event: ev(),
          moneyEffectsApplied: ["payment.approved:k1", "payment.approved:k1"],
        }),
      MoneyError,
    );
  });
});

describe("B19 — payment summary from facts", () => {
  it("reports the paid vs net with excess", () => {
    const s = paymentSummaryLine({
      currency: "SAR",
      approvedMinor: "12000",
      invoiceNetMinor: "10000",
    });
    assert.equal(s.excessMinor, "2000");
    assert.ok(s.text.includes("12000"));
  });

  it("reports zero excess when underpaid", () => {
    const s = paymentSummaryLine({
      currency: "SAR",
      approvedMinor: "8000",
      invoiceNetMinor: "10000",
    });
    assert.equal(s.excessMinor, "0");
  });

  it("rejects non-numeric amounts", () => {
    assert.throws(
      () =>
        paymentSummaryLine({
          currency: "SAR",
          approvedMinor: "abc",
          invoiceNetMinor: "10000",
        }),
      MoneyError,
    );
  });
});

describe("B20 — WhatsApp share never claims delivery", () => {
  it("builds a valid wa.me link without claiming delivery", () => {
    const s = buildWhatsAppShare({
      phone: "967777123456",
      message: "فاتورتك جاهزة",
      hasAttachment: false,
    });
    assert.ok(s.url.startsWith("https://wa.me/967777123456?text="));
    assert.equal(s.deliveryClaimed, false);
    assert.equal(s.manualAttachment, true);
  });

  it("rejects an invalid phone", () => {
    assert.throws(
      () => buildWhatsAppShare({ phone: "+967 777", message: "x", hasAttachment: false }),
      MoneyError,
    );
  });

  it("rejects an empty message", () => {
    assert.throws(
      () => buildWhatsAppShare({ phone: "967777123456", message: "  ", hasAttachment: false }),
      MoneyError,
    );
  });

  it("refuses a delivery claim", () => {
    const s = buildWhatsAppShare({
      phone: "967777123456",
      message: "x",
      hasAttachment: true,
    });
    assert.equal(assertNoDeliveryClaim(s), true);
    assert.throws(
      () => assertNoDeliveryClaim({ ...s, deliveryClaimed: true as never }),
      MoneyError,
    );
  });

  it("policy forbids auto-send", () => {
    assert.equal(WHATSAPP_AUTO_SEND_FORBIDDEN, true);
  });
});
