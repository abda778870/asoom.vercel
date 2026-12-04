import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { decryptEmailConnection } from "../../src/lib/email-crypto";
async function run() {
  const secret = "test-service-role-key-with-at-least-32-chars";
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://smtp-settings-test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: secret,
  });
  let missingMigration = false;
  let role = "staff",
    active = true,
    cipher: string | null = null,
    fail = false,
    rate = false,
    sends = 0,
    writes = 0;
  let transportPassword = "";
  Object.defineProperty(nodemailer, "createTransport", {
    value: (options: {
      host: string;
      port: number;
      requireTLS: boolean;
      auth: { pass: string };
    }) => {
      assert.equal(options.host, "smtp.gmail.com");
      assert.equal(options.port, 465);
      assert.equal(options.requireTLS, true);
      transportPassword = options.auth.pass;
      return {
        close() {},
        async verify() {
          if (fail) throw new Error("private-password-provider-error");
          return true;
        },
        async sendMail(message: { to: { address: string }; text: string }) {
          sends++;
          assert.equal(message.to.address, "owner@example.test");
          assert.match(message.text, /ليس كود استرداد/);
          return { accepted: [message.to.address] };
        },
      };
    },
  });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/rpc/email_settings_ready"))
      return new Response(
        missingMigration
          ? JSON.stringify({ code: "PGRST202", message: "missing" })
          : "true",
        {
          status: missingMigration ? 404 : 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    assert.equal(url.origin, "https://smtp-settings-test.supabase.co");
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname === "/auth/v1/user")
      return json({
        id: "uid",
        email: "owner@example.test",
        email_confirmed_at: "2026-01-01",
      });
    if (url.pathname.endsWith("/rpc/my_profile"))
      return json({
        id: "uid",
        active,
        role,
        permissions: { workAdmin: true },
      });
    if (url.pathname.endsWith("/rpc/check_rate_limit")) return json(!rate);
    if (url.pathname === "/rest/v1/integration_settings") {
      assert.equal(url.searchParams.get("id") || "eq.smtp", "eq.smtp");
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        writes++;
        assert.equal(body.id, "smtp");
        assert.ok(!body.encrypted_value.includes("abcdefghijklmnop"));
        cipher = body.encrypted_value;
        return new Response(null, { status: 201 });
      }
      return json(
        cipher ? [{ encrypted_value: cipher, verified_at: "2026-01-01" }] : [],
      );
    }
    throw new Error("unexpected endpoint " + url.pathname);
  };
  const { GET, POST } =
    await import("../../src/app/api/integrations/email/route");
  const headers = {
    Authorization: "Bearer token",
    "Content-Type": "application/json",
  };
  const get = () =>
    GET(new Request("https://app.test/api/integrations/email", { headers }));
  const body = {
    action: "save",
    provider: "gmail",
    user: "owner@example.test",
    from: "ignored@example.test",
    password: "abcd efgh ijkl mnop",
    testEmail: "owner@example.test",
  };
  const post = (data: unknown = body) =>
    POST(
      new Request("https://app.test/api/integrations/email", {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      }),
    );
  assert.equal((await get()).status, 403);
  assert.equal((await post()).status, 403);
  assert.equal(sends, 0);
  role = "admin";
  active = false;
  assert.equal((await post()).status, 403);
  active = true;
  missingMigration = true;
  assert.equal((await (await get()).json()).migrationRequired, true);
  assert.equal((await post()).status, 503);
  assert.equal(sends, 0);
  assert.equal(writes, 0);
  missingMigration = false;
  const initial = await get();
  assert.equal((await initial.json()).configured, false);
  assert.equal((await post({ ...body, provider: "127.0.0.1" })).status, 400);
  assert.equal(sends, 0);
  const saved = await post();
  assert.equal(saved.status, 200);
  assert.doesNotMatch(await saved.text(), /abcdefghijklmnop|abcd efgh/);
  assert.equal(sends, 1);
  assert.equal(writes, 1);
  assert.equal(transportPassword, "abcdefghijklmnop");
  assert.equal(
    decryptEmailConnection(cipher!, secret).from,
    "owner@example.test",
  );
  const status = await (await get()).json();
  assert.equal(status.configured, true);
  assert.equal(status.provider, "gmail");
  assert.equal(status.password, undefined);
  assert.equal(status.encrypted_value, undefined);
  assert.ok(!JSON.stringify(status).includes(cipher!));
  const { codeMailer } = await import("../../src/lib/code-mailer");
  const mailer = await codeMailer();
  assert.equal(mailer.from, "owner@example.test");
  assert.equal(transportPassword, "abcdefghijklmnop");
  mailer.transport.close();
  assert.equal((await post({ ...body, password: "" })).status, 200);
  assert.equal(transportPassword, "abcdefghijklmnop");
  const old = cipher;
  fail = true;
  const failed = await post({ ...body, password: "different-app-pass" });
  assert.equal(failed.status, 502);
  assert.doesNotMatch(
    await failed.text(),
    /private-password-provider-error|different-app-pass/,
  );
  assert.equal(cipher, old);
  assert.equal(writes, 2);
  fail = false;
  assert.equal(
    (await post({ action: "test", testEmail: "owner@example.test" })).status,
    200,
  );
  assert.equal(writes, 2);
  rate = true;
  assert.equal((await post()).status, 429);
  console.log("SMTP settings API contracts pass");
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
