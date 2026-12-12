import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { usernameSession } from "../src/lib/staff-login";
function mocks(
  options: {
    missing?: boolean;
    inactive?: boolean;
    deleted?: boolean;
    identityError?: boolean;
    loginError?: boolean;
    wrongUser?: boolean;
    email?: string;
  } = {},
) {
  const emails: string[] = [];
  const admin = {
    from: () => ({
      select: () => ({
        eq: () => ({
          is: (column: string, value: unknown) => {
            assert.equal(column, "deleted_at");
            assert.equal(value, null);
            return {
              maybeSingle: async () => ({
                data: options.missing
                  ? null
                  : {
                      id: "account",
                      active: !options.inactive,
                      deleted_at: options.deleted
                        ? "2026-11-28T12:00:00Z"
                        : null,
                    },
                error: null,
              }),
            };
          },
        }),
      }),
    }),
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: { email: options.email || "owner@example.test" } },
          error: options.identityError,
        }),
      },
    },
  } as unknown as SupabaseClient;
  const auth = {
    auth: {
      signInWithPassword: async ({ email }: { email: string }) => {
        emails.push(email);
        return {
          data: {
            session: { access_token: "test-token" },
            user: { id: options.wrongUser ? "wrong" : "account" },
          },
          error: options.loginError,
        };
      },
    },
  } as unknown as SupabaseClient;
  return { admin, auth, emails };
}
test("username authentication resolves current real email for admins and real-email staff", async () => {
  const m = mocks();
  const result = await usernameSession(
    m.admin,
    m.auth,
    "asoom",
    "private-test-password",
  );
  assert.equal(result?.access_token, "test-token");
  assert.deepEqual(m.emails, ["owner@example.test"]);
  assert.ok(!JSON.stringify(result).includes("owner@example.test"));
});
test("legacy technical username accounts still use their actual Auth identity", async () => {
  const m = mocks({ email: "worker@staff.asoom.internal" });
  assert.ok(await usernameSession(m.admin, m.auth, "worker", "private"));
  assert.deepEqual(m.emails, ["worker@staff.asoom.internal"]);
});
test("unknown, inactive, wrong password and mismatched identity never get a session", async () => {
  for (const options of [
    { missing: true },
    { inactive: true },
    { deleted: true },
    { loginError: true },
    { wrongUser: true },
  ]) {
    const m = mocks(options);
    assert.equal(
      await usernameSession(m.admin, m.auth, "worker", "private"),
      null,
    );
    assert.equal(m.emails.length, 1);
  }
  const m = mocks({ identityError: true });
  await assert.rejects(() =>
    usernameSession(m.admin, m.auth, "worker", "private"),
  );
  assert.equal(m.emails.length, 0);
});
