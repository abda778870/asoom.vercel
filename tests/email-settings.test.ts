import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  encryptEmailConnection,
  decryptEmailConnection,
  validateEmailConnection,
  type EmailConnection,
} from "../src/lib/email-crypto";
const connection: EmailConnection = {
  provider: "gmail",
  user: "owner@example.test",
  from: "owner@example.test",
  password: "abcd efgh ijkl mnop",
};
test("SMTP settings encrypt with randomized authenticated domain-separated encryption and normalized app password", () => {
  const key = "test-secret-32-characters-long-for-email-only";
  const a = encryptEmailConnection(connection, key),
    b = encryptEmailConnection(connection, key);
  assert.notEqual(a, b);
  assert.ok(!a.includes("abcd"));
  assert.deepEqual(decryptEmailConnection(a, key), {
    ...connection,
    password: "abcdefghijklmnop",
  });
  assert.throws(() => decryptEmailConnection(a, key + "wrong"));
  assert.throws(() => decryptEmailConnection(a.slice(0, -4) + "AAAA", key));
  assert.throws(() => encryptEmailConnection(connection, "short"));
  assert.throws(() =>
    decryptEmailConnection("v1.invalid.invalid.invalid", key),
  );
});
test("only fixed mail providers are accepted; Gmail sender matches login, no arbitrary SMTP host/SSRF", () => {
  assert.throws(() =>
    validateEmailConnection({
      ...connection,
      provider: "localhost" as EmailConnection["provider"],
    }),
  );
  assert.throws(() =>
    validateEmailConnection({
      ...connection,
      provider: "__proto__" as EmailConnection["provider"],
    }),
  );
  assert.throws(() =>
    validateEmailConnection({ ...connection, from: "other@example.test" }),
  );
  assert.throws(() => validateEmailConnection({ ...connection, password: "" }));
});
test("only system admins can save/test SMTP; password is never returned, kept on blank edit, failed test leaves old settings", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "tests/helpers/email-settings-api.ts",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.match(output, /SMTP settings API contracts pass/);
});
