// Child-process contract test: server-only exports load under their intended React condition.
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { emailCodeDigest } from "../../src/lib/email-onboarding";
async function run() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://contract-test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key-only";
  const uid = "20000000-0000-4000-8000-000000000001";
  let authEmail = "staff@staff.asoom.internal",
    active = true,
    denied = false,
    migrationMissing = false,
    mailFails = false,
    updateFails = false;
  let challenge: {
    id: string;
    email: string;
    digest: string;
    consumed: boolean;
  } | null = null;
  let lastCode = "",
    sent = 0,
    updates = 0,
    reads = 0;
  Object.defineProperty(nodemailer, "createTransport", {
    value: (config: { requireTLS: boolean; secure: boolean }) => {
      assert.equal(config.requireTLS, true);
      assert.equal(config.secure, true);
      return {
        close() {},
        async sendMail(message: { to: { address: string }; text: string }) {
          sent++;
          lastCode = message.text.match(/\b\d{8}\b/)![0];
          assert.equal(message.to.address, challenge!.email);
          if (mailFails) throw new Error("private SMTP failure");
          return { accepted: [message.to.address] };
        },
      };
    },
  });
  globalThis.fetch = async (input, init) => {
    reads++;
    const url = new URL(String(input));
    if (url.pathname.endsWith("/rpc/email_settings_ready"))
      return new Response("true", {
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname === "/rest/v1/integration_settings")
      return new Response("[]", {
        headers: { "Content-Type": "application/json" },
      });
    assert.equal(url.origin, "https://contract-test.supabase.co");
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname === "/auth/v1/user")
      return json({
        id: uid,
        email: authEmail,
        email_confirmed_at: "2026-01-01T00:00:00Z",
      });
    if (url.pathname.endsWith("/rpc/my_profile"))
      return json({ id: uid, active, role: "staff", permissions: {} });
    if (url.pathname.endsWith("/rpc/check_rate_limit")) return json(!denied);
    if (url.pathname.endsWith("/rpc/start_email_onboarding")) {
      if (migrationMissing)
        return json({ code: "PGRST202", message: "missing" }, 404);
      assert.equal(body.uid, uid);
      challenge = {
        id: body.challenge,
        email: body.address,
        digest: body.digest,
        consumed: false,
      };
      return json(null);
    }
    if (url.pathname.endsWith("/rpc/consume_email_onboarding")) {
      assert.equal(body.uid, uid);
      if (
        !challenge ||
        challenge.consumed ||
        body.challenge !== challenge.id ||
        body.digest !== challenge.digest
      )
        return json(null);
      challenge.consumed = true;
      return json(challenge.email);
    }
    if (url.pathname === "/rest/v1/email_onboarding_challenges") {
      if (init?.method === "DELETE") {
        challenge = null;
        return new Response(null, { status: 204 });
      }
      return json(challenge ? [{ email: challenge.email }] : []);
    }
    if (url.pathname === `/auth/v1/admin/users/${uid}`) {
      updates++;
      assert.equal(challenge?.consumed, true);
      assert.equal(body.email, challenge.email);
      assert.equal(body.email_confirm, true);
      if (updateFails)
        return json(
          { msg: "private duplicate address", code: "email_exists" },
          422,
        );
      authEmail = body.email;
      return json({
        id: uid,
        email: authEmail,
        email_confirmed_at: "2026-01-01T00:00:00Z",
      });
    }
    throw new Error(`Unexpected mock endpoint: ${url.pathname}`);
  };
  const { POST } = await import("../../src/app/api/account/email/route");
  async function request(body: unknown, token = true) {
    return POST(
      new Request("https://app.test/api/account/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer test-token" } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  }
  assert.equal((await request({ action: "send" }, false)).status, 401);
  assert.equal(reads, 0);
  authEmail = "real@example.test";
  assert.equal(
    (await request({ action: "send", email: "proof@example.test" })).status,
    403,
  );
  authEmail = "staff@staff.asoom.internal";
  active = false;
  assert.equal(
    (await request({ action: "send", email: "proof@example.test" })).status,
    403,
  );
  active = true;
  assert.equal(
    (await request({ action: "send", email: "proof@example.test" })).status,
    503,
  );
  assert.equal(sent, 0);
  Object.assign(process.env, {
    SMTP_HOST: "smtp.example.test",
    SMTP_PORT: "465",
    SMTP_USER: "smtp-test",
    SMTP_PASSWORD: "private-test-only",
    SMTP_FROM: "verified@example.test",
  });
  assert.equal(
    (await request({ action: "send", email: "staff@staff.asoom.internal" }))
      .status,
    400,
  );
  denied = true;
  assert.equal(
    (await request({ action: "send", email: "proof@example.test" })).status,
    429,
  );
  denied = false;
  migrationMissing = true;
  assert.equal(
    (await request({ action: "send", email: "proof@example.test" })).status,
    503,
  );
  assert.equal(sent, 0);
  migrationMissing = false;
  mailFails = true;
  assert.equal(
    (await request({ action: "send", email: "proof@example.test" })).status,
    503,
  );
  assert.equal(challenge, null);
  mailFails = false;
  const sentResponse = await request({
    action: "send",
    email: "proof@example.test",
  });
  assert.equal(sentResponse.status, 200);
  const result = await sentResponse.json();
  assert.ok(result.challenge);
  assert.equal(result.code, undefined);
  assert.ok(!JSON.stringify(result).includes(lastCode));
  assert.equal(updates, 0);
  assert.equal(authEmail, "staff@staff.asoom.internal");
  const expected = emailCodeDigest(
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    uid,
    result.challenge,
    "proof@example.test",
    lastCode,
  );
  assert.equal((challenge as { digest: string } | null)?.digest, expected);
  const wrong = (Number(lastCode) + 1) % 100000000;
  assert.equal(
    (
      await request({
        action: "verify",
        challenge: result.challenge,
        code: String(wrong).padStart(8, "0"),
      })
    ).status,
    400,
  );
  assert.equal(updates, 0);
  // Client can substitute an address, but only the proved, stored destination may reach Auth.
  const verified = await request({
    action: "verify",
    challenge: result.challenge,
    code: lastCode,
    email: "attacker@example.test",
  });
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).email, "proof@example.test");
  assert.equal(updates, 1);
  assert.equal(
    (
      await request({
        action: "verify",
        challenge: result.challenge,
        code: lastCode,
      })
    ).status,
    403,
  );
  assert.equal(updates, 1);
  authEmail = "staff@staff.asoom.internal";
  updateFails = true;
  const duplicate = await (
    await request({ action: "send", email: "duplicate@example.test" })
  ).json();
  const failed = await request({
    action: "verify",
    challenge: duplicate.challenge,
    code: lastCode,
  });
  assert.equal(failed.status, 409);
  assert.doesNotMatch(await failed.text(), /private duplicate/);
  assert.equal(authEmail, "staff@staff.asoom.internal");
  assert.equal(challenge, null);
  console.log(
    "Email onboarding API contracts pass; no live SMTP/Auth requests made.",
  );
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
