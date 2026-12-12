import assert from "node:assert/strict";
import nodemailer from "nodemailer";
async function run() {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://recovery-test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-server-key",
  });
  let exists = true,
    active = true,
    confirmed = true,
    limited = false,
    mailFails = false,
    sent = 0,
    generated = 0;
  Object.defineProperty(nodemailer, "createTransport", {
    value: (options: { requireTLS: boolean }) => {
      assert.equal(options.requireTLS, true);
      return {
        close() {},
        async sendMail(message: {
          text: string;
          html: string;
          to: { address: string };
        }) {
          sent++;
          assert.equal(message.to.address, "owner@example.test");
          assert.match(message.text, /00123456/);
          assert.doesNotMatch(message.text, /http|Supabase/i);
          assert.doesNotMatch(message.html, /href=/);
          if (mailFails) throw new Error("private SMTP error");
          return { accepted: [message.to.address] };
        },
      };
    },
  });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/rpc/email_settings_ready"))
      return new Response("true", {
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname === "/rest/v1/integration_settings")
      return new Response("[]", {
        headers: { "Content-Type": "application/json" },
      });
    assert.equal(url.origin, "https://recovery-test.supabase.co");
    const body = JSON.parse(String(init?.body || "{}"));
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname.endsWith("/rpc/check_rate_limit")) return json(!limited);
    if (url.pathname.endsWith("/generate_link")) {
      generated++;
      assert.equal(body.type, "recovery");
      assert.equal(body.email, "owner@example.test");
      return exists
        ? json({
            id: "user-id",
            email: "owner@example.test",
            email_confirmed_at: confirmed ? "2026-01-01" : null,
            email_otp: "00123456",
            action_link: "private-link",
            hashed_token: "private-hash",
            verification_type: "recovery",
          })
        : json({ code: "user_not_found", msg: "not found" }, 404);
    }
    if (url.pathname === "/rest/v1/profiles") return json([{ active }]);
    throw new Error("Unexpected endpoint " + url.pathname);
  };
  const { POST } = await import("../../src/app/api/auth/recovery/route");
  const call = (email = "owner@example.test") =>
    POST(
      new Request("https://app.test/api/auth/recovery", {
        method: "POST",
        body: JSON.stringify({ email }),
        headers: { "Content-Type": "application/json" },
      }),
    );
  assert.equal((await call("staff@staff.asoom.internal")).status, 400);
  assert.equal((await call()).status, 503);
  assert.equal(generated, 0);
  Object.assign(process.env, {
    SMTP_HOST: "smtp.example.test",
    SMTP_USER: "test-user",
    SMTP_PASSWORD: "test-only",
    SMTP_FROM: "verified@example.test",
    SMTP_PORT: "465",
  });
  limited = true;
  assert.equal((await call()).status, 429);
  limited = false;
  const success = await call();
  assert.equal(success.status, 200);
  const publicResult = await success.text();
  assert.doesNotMatch(publicResult, /00123456|private-link|private-hash/);
  assert.equal(sent, 1);
  for (const change of [
    () => {
      exists = false;
    },
    () => {
      exists = true;
      active = false;
    },
    () => {
      active = true;
      confirmed = false;
    },
  ]) {
    change();
    const response = await call();
    assert.equal(response.status, 200);
    assert.equal(await response.text(), publicResult);
    assert.equal(sent, 1);
  }
  confirmed = true;
  mailFails = true;
  const rejected = await call();
  assert.equal(rejected.status, 200);
  assert.equal(await rejected.text(), publicResult);
  assert.equal(sent, 2);
  console.log("System recovery mail contracts pass");
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
