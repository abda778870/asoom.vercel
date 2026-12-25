import test from "node:test";
import assert from "node:assert/strict";
import { intakeWhatsAppPhone } from "../src/lib/intake/whatsapp-phone";

test("intake WhatsApp contact accepts Yemen local, international and Arabic digits", () => {
  for (const input of [
    "777000123",
    "+967777000123",
    "00967777000123",
    "٧٧٧ ٠٠٠ ١٢٣",
    "۹۶۷۷۷۷۰۰۰۱۲۳",
  ]) {
    assert.equal(intakeWhatsAppPhone(input), "967777000123");
  }
  assert.equal(intakeWhatsAppPhone("+966 50 123 4567"), "966501234567");
  assert.equal(intakeWhatsAppPhone("+123456789"), "123456789");
});
test("intake WhatsApp refuses invalid or ambiguous recipient strings", () => {
  for (const input of [
    "",
    "abc777000123",
    "123",
    "++967777000123",
    "0",
    "1234567890123456",
    "967+777000123",
  ]) {
    assert.equal(intakeWhatsAppPhone(input), null);
  }
});
