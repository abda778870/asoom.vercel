import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeRecoveryCode,
  requestRecoveryCode,
  verifyRecoveryCode,
  saveRecoveredPassword,
} from "../src/lib/recovery-code";
import { readFileSync } from "node:fs";
function mock(
  options: {
    invalid?: boolean;
    wrongUser?: boolean;
    rate?: boolean;
    saveError?: boolean;
    logoutError?: boolean;
  } = {},
) {
  const calls: { kind: string; value?: unknown }[] = [];
  const auth = {
    resetPasswordForEmail: async (email: string) => {
      calls.push({ kind: "request", value: email });
      return { error: options.rate ? { status: 429 } : null };
    },
    verifyOtp: async (value: unknown) => {
      calls.push({ kind: "verify", value });
      return {
        data: {
          session: options.invalid
            ? null
            : {
                user: {
                  id: "user-1",
                  email: options.wrongUser
                    ? "other@example.test"
                    : "owner@example.test",
                },
              },
          user: {
            email: options.wrongUser
              ? "other@example.test"
              : "owner@example.test",
          },
        },
        error: options.invalid ? { code: "otp_expired" } : null,
      };
    },
    updateUser: async (value: unknown) => {
      calls.push({ kind: "save", value });
      return { error: options.saveError ? { code: "weak_password" } : null };
    },
    signOut: async () => {
      calls.push({ kind: "logout" });
      return { error: options.logoutError ? {} : null };
    },
  } as unknown as Parameters<typeof requestRecoveryCode>[0];
  return { auth, calls };
}
test("recovery OTP normalizes Arabic/Persian digits without stripping leading zeroes", () => {
  assert.equal(normalizeRecoveryCode(" ٠٠١٢٣٤ "), "001234");
  assert.equal(normalizeRecoveryCode("۰۰۱۲۳۴"), "001234");
  for (const v of ["123", "12345x", "12345678901", "1 2 3 4 5 6"])
    assert.equal(normalizeRecoveryCode(v), null);
});
test("recovery requests go through native reset flow and handle limits without creating users", async () => {
  const m = mock();
  assert.equal(
    await requestRecoveryCode(
      m.auth,
      " OWNER@example.test ",
      "https://app.test",
    ),
    "owner@example.test",
  );
  assert.deepEqual(m.calls, [{ kind: "request", value: "owner@example.test" }]);
  await assert.rejects(
    () =>
      requestRecoveryCode(
        mock({ rate: true }).auth,
        "owner@example.test",
        "https://app.test",
      ),
    /انتظري/,
  );
  const invalid = mock();
  await assert.rejects(() =>
    requestRecoveryCode(
      invalid.auth,
      "name@staff.asoom.internal",
      "https://app.test",
    ),
  );
  assert.equal(invalid.calls.length, 0);
});
test("only native recovery OTP with matching identity advances; expired or mismatched code does not", async () => {
  const m = mock();
  assert.equal(
    await verifyRecoveryCode(m.auth, "owner@example.test", "٠٠١٢٣٤"),
    "user-1",
  );
  assert.deepEqual(m.calls[0].value, {
    email: "owner@example.test",
    token: "001234",
    type: "recovery",
  });
  for (const options of [{ invalid: true }, { wrongUser: true }])
    await assert.rejects(() =>
      verifyRecoveryCode(mock(options).auth, "owner@example.test", "001234"),
    );
});
test("password failure is retryable; failed logout does not hide a successful password save", async () => {
  const failed = mock({ saveError: true });
  await assert.rejects(() =>
    saveRecoveredPassword(failed.auth, "private-test-password"),
  );
  assert.ok(!failed.calls.some((c) => c.kind === "logout"));
  assert.deepEqual(
    await saveRecoveredPassword(mock().auth, "private-test-password"),
    { signedOut: true },
  );
  assert.deepEqual(
    await saveRecoveredPassword(
      mock({ logoutError: true }).auth,
      "private-test-password",
    ),
    { signedOut: false },
  );
});
test("OTP page never persists recovery secrets or generates its own code, and template includes provider token", () => {
  const source = readFileSync("src/app/forgot-password/page.tsx", "utf8");
  assert.doesNotMatch(
    source,
    /localStorage|sessionStorage|Math.random|adminClient|signInWithOtp|shouldCreateUser/,
  );
  assert.match(source, /verifiedUser.current/);
  assert.match(source, /supabase.auth.getUser/);
  const template = readFileSync(
    "supabase/email-templates/recovery-code.html",
    "utf8",
  );
  assert.match(template, /\{\{ \.Token \}\}/);
});
