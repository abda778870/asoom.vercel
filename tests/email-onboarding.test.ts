import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  emailCodeDigest,
  newEmailCode,
  normalizeEmailCode,
} from "../src/lib/email-onboarding";
import { canManageWork, type Profile } from "../src/lib/domain";
test("email proof uses random eight digits, preserves zeros, and binds digest to every proof field", () => {
  for (let i = 0; i < 100; i++) assert.match(newEmailCode(), /^\d{8}$/);
  assert.equal(normalizeEmailCode(" ٠٠١٢٣٤٥٦ "), "00123456");
  assert.equal(normalizeEmailCode("۰۰۱۲۳۴۵۶"), "00123456");
  for (const value of ["0012345", "001234567", "1234-5678", null, 12345678])
    assert.equal(normalizeEmailCode(value), null);
  const values = [
    "secret",
    "uid",
    "challenge",
    "email@example.test",
    "00123456",
  ] as const;
  const digest = emailCodeDigest(...values);
  assert.match(digest, /^[a-f0-9]{64}$/);
  for (let i = 0; i < values.length; i++) {
    const changed = [...values] as string[];
    changed[i] += "other";
    assert.notEqual(
      emailCodeDigest(
        changed[0],
        changed[1],
        changed[2],
        changed[3],
        changed[4],
      ),
      digest,
    );
  }
});
test("full business access is a capability and does not mutate staff into system administrators", () => {
  const staff: Profile = {
    id: "staff",
    name: "موظفة",
    username: "staff",
    active: true,
    role: "staff",
    permissions: { add: false, payment: false, delete: false, profit: false },
  };
  assert.equal(canManageWork(staff), false);
  staff.permissions.workAdmin = true;
  assert.equal(canManageWork(staff), true);
  assert.equal(staff.role, "staff");
});
test("onboarding server never trusts a client destination to confirm, or returns/logs the secret code", () => {
  const route = readFileSync("src/app/api/account/email/route.ts", "utf8");
  assert.ok(
    route.indexOf('rpc("consume_email_onboarding"') <
      route.indexOf("updateUserById"),
  );
  assert.match(route, /email: email|\{\s*email,\s*email_confirm: true/);
  assert.match(route, /endsWith\("@staff.asoom.internal"\)/);
  assert.match(
    readFileSync("src/lib/code-mailer.ts", "utf8"),
    /requireTLS: true/,
  );
  assert.doesNotMatch(
    route,
    /console\.|json\(\{\s*code|email:\s*body.email[\s\S]*email_confirm/,
  );
  const app = readFileSync("src/components/sales-app.tsx", "utf8");
  assert.match(app, /className="sidebar-logout"/);
  assert.equal(
    (app.match(/onClick=\{logout\}/g) || []).length,
    1,
    "logout appears only in the sidebar",
  );
  assert.doesNotMatch(app, /mobile-logout|aria-label="تسجيل الخروج"/);
  assert.match(app, /scope: "local"/);
  assert.doesNotMatch(
    readFileSync("src/components/views.tsx", "utf8"),
    /onLogout/,
  );
  for (const file of [
    "src/app/api/backup/route.ts",
    "src/app/api/integrations/telegram/route.ts",
  ]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /workAdmin/);
  }
});

test("authenticated email API contracts reject bypasses and SMTP failures and only confirm a consumed proof", async () => {
  const { execFileSync } = await import("node:child_process");
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "tests/helpers/email-onboarding-api.ts",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.match(output, /Email onboarding API contracts pass/);
});
