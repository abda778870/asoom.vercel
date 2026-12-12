import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
test("system recovery emails contain native OTP not links; reject missing config and hide account existence", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "tests/helpers/system-recovery-api.ts",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.match(output, /System recovery mail contracts pass/);
});
import { invoiceGreeting } from "../src/lib/invoice-message";
import { whatsappLink } from "../src/lib/domain";
test("invoice greeting opens the customer number with personalized text without claiming delivery", () => {
  const text = invoiceGreeting("سارة", 1001);
  assert.match(text, /مرحباً سارة/);
  assert.match(text, /ASOOM WORLDS/);
  assert.match(text, /#AS-1001/);
  assert.match(text, /الرسالة التالية/);
  const url = new URL(whatsappLink("777123456", text));
  assert.equal(url.pathname, "/967777123456");
  assert.equal(url.searchParams.get("text"), text);
});
