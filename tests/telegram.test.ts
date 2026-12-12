import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decryptTelegramConnection,
  encryptTelegramConnection,
  validateTelegramConnection,
} from "../src/lib/telegram-crypto";
import {
  telegramRequest,
  testTelegramConnection,
} from "../src/lib/telegram-client";
import { loadTelegramConfig } from "../scripts/load-telegram-config.mjs";
import { checkAutomation } from "../scripts/check-automation.mjs";
const connection = {
  token: "123456789:TEST_ONLY_abcdefghijklmnopqrstuvwxyz",
  chatId: "-1001234567890",
};
const secret = "test-only-encryption-key-at-least-32-characters";

test("saved Telegram credentials are authenticated encrypted with randomized ciphertext", () => {
  const encrypted = encryptTelegramConnection(connection, secret);
  assert.notEqual(encrypted, encryptTelegramConnection(connection, secret));
  assert.deepEqual(decryptTelegramConnection(encrypted, secret), connection);
  assert.ok(!encrypted.includes(connection.token));
  assert.ok(!encrypted.includes(connection.chatId));
  assert.throws(
    () => decryptTelegramConnection(encrypted, `${secret}wrong`),
    /تعذر فك/,
  );
  const parts = encrypted.split(".");
  parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(
    () => decryptTelegramConnection(parts.join("."), secret),
    /تعذر فك/,
  );
  assert.throws(
    () => encryptTelegramConnection(connection, "short"),
    /مفتاح تشفير/,
  );
});

test("bot tokens and destination IDs are validated without leaking their values", () => {
  assert.deepEqual(
    validateTelegramConnection({
      token: ` ${connection.token} `,
      chatId: " @channel_name ",
    }),
    { token: connection.token, chatId: "@channel_name" },
  );
  for (const invalid of [
    { ...connection, token: "bad/private/token" },
    { ...connection, chatId: "https://malicious.test" },
    { ...connection, chatId: "-100\nINJECT=value" },
  ]) {
    assert.throws(() => validateTelegramConnection(invalid));
  }
});

test("testing a bot requires both bot authentication and confirmed test-message delivery", async () => {
  const requests: string[] = [];
  const fake: typeof fetch = async (input, init) => {
    requests.push(String(input));
    if (String(input).endsWith("sendMessage")) {
      assert.equal((init!.body as FormData).get("chat_id"), connection.chatId);
      assert.match(
        String((init!.body as FormData).get("text")),
        /ليست نسخة احتياطية/,
      );
    }
    assert.equal(init?.redirect, "error");
    return Response.json({ ok: true, result: {} });
  };
  await testTelegramConnection(connection, fake);
  assert.equal(requests.length, 2);
  assert.ok(requests[0].endsWith("getMe"));
  assert.ok(requests[1].endsWith("sendMessage"));
});

test("Telegram rejects network/HTML/API failures with sanitized errors and never claims successful delivery", async () => {
  for (const fake of [
    async () => {
      throw new Error(connection.token);
    },
    async () => new Response("HTML", { status: 502 }),
    async () => Response.json({ ok: false, description: connection.token }),
    async () => Response.json({ ok: true }, { status: 403 }),
  ]) {
    await assert.rejects(
      () =>
        telegramRequest(connection, "getMe", undefined, fake as typeof fetch),
      (error: Error) => {
        assert.ok(!error.message.includes(connection.token));
        assert.match(error.message, /لم يؤكد/);
        return true;
      },
    );
  }
});

test("daily backup can obtain the saved bot securely without duplicate Telegram repository secrets", async () => {
  const env = {
    APP_URL: "https://sales.example.test",
    CRON_SECRET: secret,
    SUPABASE_DB_URL: "postgresql://test:fake@example.test/postgres",
    BACKUP_ENCRYPTION_PASSWORD: secret,
  };
  assert.equal(checkAutomation("backup", env).state, "ready");
  const loaded = await loadTelegramConfig(env, async (input, init) => {
    assert.equal(input, `${env.APP_URL}/api/cron/backup-config`);
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      `Bearer ${secret}`,
    );
    return Response.json(connection);
  });
  assert.deepEqual(loaded, connection);
  assert.equal(
    checkAutomation("backup", { ...env, CRON_SECRET: "short" }).state,
    "invalid",
  );
  assert.equal(
    checkAutomation("backup", { ...env, APP_URL: "http://sales.example.test" })
      .state,
    "invalid",
  );
  for (const fake of [
    async () => Response.json({ error: connection.token }, { status: 401 }),
    async () => new Response("HTML"),
    async () =>
      Response.json({
        ...connection,
        token: `${connection.token}\nINJECT=value`,
      }),
  ]) {
    await assert.rejects(
      () => loadTelegramConfig(env, fake as typeof fetch),
      (error: Error) => !error.message.includes(connection.token),
    );
  }
});
