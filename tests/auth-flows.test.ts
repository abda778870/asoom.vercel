import test from "node:test";
import assert from "node:assert/strict";
import type { Session } from "@supabase/supabase-js";
import { recoverySession } from "../src/lib/recovery-auth";
import { authFeedback, realEmail } from "../src/lib/auth-feedback";
import { readFileSync } from "node:fs";
const session = {
  access_token: "test-only",
  user: { id: "test-user" },
} as Session;
function mock(
  options: { existing?: boolean; codeError?: boolean; otpError?: boolean } = {},
) {
  const calls: string[] = [];
  const auth = {
    getSession: async () => {
      calls.push("session");
      return {
        data: { session: options.existing ? session : null },
        error: null,
      };
    },
    exchangeCodeForSession: async () => {
      calls.push("code");
      return {
        data: { session: options.codeError ? null : session },
        error: options.codeError,
      };
    },
    verifyOtp: async () => {
      calls.push("otp");
      return {
        data: { session: options.otpError ? null : session },
        error: options.otpError,
      };
    },
  } as unknown as Parameters<typeof recoverySession>[0];
  return { auth, calls };
}
test("recovery handles SDK session, PKCE code, explicit recovery/invite token hash, absent/expired links", async () => {
  const existing = mock({ existing: true });
  assert.equal(
    await recoverySession(existing.auth, "https://app.test/reset-password"),
    session,
  );
  const pkce = mock();
  assert.equal(
    await recoverySession(
      pkce.auth,
      "https://app.test/reset-password?code=test",
    ),
    session,
  );
  assert.deepEqual(pkce.calls, ["session", "code"]);
  for (const type of ["recovery", "invite"]) {
    const m = mock();
    assert.equal(
      await recoverySession(
        m.auth,
        `https://app.test/reset-password?token_hash=test&type=${type}`,
      ),
      session,
    );
    assert.deepEqual(m.calls, ["otp"]);
  }
  assert.equal(
    await recoverySession(mock().auth, "https://app.test/reset-password"),
    null,
  );
  for (const url of [
    "?error=expired&error_description=private-secret",
    "#error_code=otp_expired",
    "?token_hash=test&type=signup",
  ])
    await assert.rejects(
      () =>
        recoverySession(mock().auth, "https://app.test/reset-password" + url),
      (error) => {
        assert.ok(error instanceof Error);
        assert.doesNotMatch(error.message, /private-secret/);
        return true;
      },
    );
  await assert.rejects(() =>
    recoverySession(
      mock({ codeError: true }).auth,
      "https://app.test/reset-password?code=test",
    ),
  );
  await assert.rejects(() =>
    recoverySession(
      mock({ otpError: true }).auth,
      "https://app.test/reset-password?token_hash=test&type=recovery",
    ),
  );
});
test("real recovery email validation and errors never claim delivery or confirmation", () => {
  assert.equal(realEmail(" Owner@Example.com "), "owner@example.com");
  for (const email of [
    "name",
    "name@staff.asoom.internal",
    " a b@test.com ",
    "",
  ])
    assert.equal(realEmail(email), null);
  assert.match(authFeedback({ status: 429 }, "recovery"), /انتظري/);
  assert.match(authFeedback({ code: "email_not_confirmed" }), /لم يُؤكَّد/);
  assert.match(authFeedback({ code: "otp_expired" }), /منتهي/);
  assert.match(authFeedback(null, "recovery"), /SMTP/);
});
test("real email invitation never silently bypasses email ownership, and username login resolves current Auth identity", () => {
  const source = readFileSync("src/app/api/data/route.ts", "utf8");
  assert.match(source, /inviteUserByEmail/);
  assert.match(source, /client.rpc\("set_team_role"/);
  const login = readFileSync("src/lib/staff-login.ts", "utf8");
  assert.match(login, /getUserById\(profile.id\)/);
  assert.match(login, /identity\?\.data.user\?\.email/);
  const account = readFileSync("src/components/account-security.tsx", "utf8");
  assert.match(account, /supabase.auth.updateUser/);
  assert.doesNotMatch(account, /admin.updateUserById|email_confirm:\s*true/);
});
