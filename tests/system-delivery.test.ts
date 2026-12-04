import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  sendWhatsAppInvoice,
  whatsappNumber,
} from "../src/lib/whatsapp-invoice";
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
test("direct WhatsApp sends the image to the customer's normalized number, never via browser sharing", async () => {
  assert.equal(whatsappNumber("777123456"), "967777123456");
  assert.throws(() => whatsappNumber("123"));
  const calls: string[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      "Bearer private-test-only",
    );
    if (url.endsWith("/media")) {
      assert.ok(init?.body instanceof FormData);
      assert.ok(init.body.get("file") instanceof Blob);
      return new Response(JSON.stringify({ id: "123456" }));
    }
    const body = JSON.parse(String(init?.body));
    assert.equal(body.to, "967777123456");
    assert.equal(body.type, "image");
    assert.deepEqual(body.image, {
      id: "123456",
      caption: "ASOOM WORLDS · فاتورة AS-1001",
    });
    return new Response(JSON.stringify({ messages: [{ id: "wamid.test" }] }));
  };
  const connection = {
    token: "private-test-only",
    phoneId: "12345",
    version: "v23.0",
  };
  assert.deepEqual(
    await sendWhatsAppInvoice(
      connection,
      "777123456",
      new Blob(["test"], { type: "image/png" }),
      1001,
      request,
    ),
    { accepted: true, recipient: "967777123456" },
  );
  assert.equal(calls.length, 2);
  await assert.rejects(
    () =>
      sendWhatsAppInvoice(
        connection,
        "777123456",
        new Blob(["test"]),
        1001,
        async () =>
          new Response(
            JSON.stringify({ error: { message: "private-test-only" } }),
            { status: 400 },
          ),
      ),
    (error) =>
      error instanceof Error && !error.message.includes("private-test-only"),
  );
});

test("WhatsApp endpoint enforces permission, configuration, confirmation, PNG validation, rate limit and server-derived recipient", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "tests/helpers/whatsapp-api.ts",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.match(output, /WhatsApp invoice API contracts pass/);
});
