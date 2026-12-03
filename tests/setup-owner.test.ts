import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { setupOwner } from "../scripts/setup-owner.mjs";

const input = {
  email: "Owner@example.com",
  name: "أسوم",
  password: "private-password-123",
};
const env = {
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "public-test",
  SUPABASE_SERVICE_ROLE_KEY: "private-service-test",
};
function mock(
  options: {
    existingOwner?: boolean;
    lookupError?: boolean;
    createError?: boolean;
    loginError?: boolean;
    unconfirmed?: boolean;
    insertError?: boolean;
    secondOwner?: boolean;
  } = {},
) {
  const calls: { kind: string; value?: unknown }[] = [];
  let lookups = 0;
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          limit: async () => {
            lookups++;
            calls.push({ kind: "lookup" });
            return {
              data:
                options.existingOwner || (options.secondOwner && lookups > 1)
                  ? [{ id: "other" }]
                  : [],
              error: options.lookupError,
            };
          },
        }),
      }),
      insert: async (value: unknown) => {
        calls.push({ kind: "insert", value });
        return { error: options.insertError };
      },
    }),
    auth: {
      admin: {
        createUser: async (value: unknown) => {
          calls.push({ kind: "create", value });
          return {
            data: { user: options.createError ? null : { id: "new-owner" } },
            error: options.createError,
          };
        },
      },
      signInWithPassword: async () => {
        calls.push({ kind: "verify" });
        return {
          error: options.loginError,
          data: {
            user: {
              id: "existing-owner",
              email: input.email.toLowerCase(),
              email_confirmed_at: options.unconfirmed ? null : "now",
            },
          },
        };
      },
    },
  };
  return {
    calls,
    makeClient: (() => client) as unknown as typeof createClient,
  };
}
test("owner setup creates confirmed Auth and admin profile without saving a password to profile", async () => {
  const m = mock();
  assert.deepEqual(await setupOwner(input, env, m.makeClient), { ok: true });
  const profile = m.calls.find((c) => c.kind === "insert")!.value as Record<
    string,
    unknown
  >;
  assert.equal(profile.role, "admin");
  assert.equal(profile.id, "new-owner");
  assert.equal(profile.active, true);
  assert.ok(!JSON.stringify(profile).includes(input.password));
  assert.equal(
    (
      m.calls.find((c) => c.kind === "create")!.value as {
        email_confirm: boolean;
      }
    ).email_confirm,
    true,
  );
});
test("existing owner or inaccessible schema never creates or changes a user", async () => {
  for (const option of [{ existingOwner: true }, { lookupError: true }]) {
    const m = mock(option);
    await assert.rejects(() => setupOwner(input, env, m.makeClient));
    assert.deepEqual(
      m.calls.map((c) => c.kind),
      ["lookup"],
    );
  }
});
test("only a verified, confirmed existing Auth account can be completed; no password reset", async () => {
  for (const option of [{ loginError: true }, { unconfirmed: true }]) {
    const m = mock({ createError: true, ...option });
    await assert.rejects(() => setupOwner(input, env, m.makeClient));
    assert.ok(!m.calls.some((c) => c.kind === "insert"));
  }
  const m = mock({ createError: true });
  await setupOwner(input, env, m.makeClient);
  assert.equal(
    (m.calls.find((c) => c.kind === "insert")!.value as { id: string }).id,
    "existing-owner",
  );
});
test("profile insert failure and a newly detected owner fail closed without deleting Auth", async () => {
  for (const option of [{ insertError: true }, { secondOwner: true }]) {
    const m = mock(option);
    await assert.rejects(() => setupOwner(input, env, m.makeClient));
    if (option.secondOwner)
      assert.ok(!m.calls.some((c) => c.kind === "insert"));
  }
});
test("invalid inputs/configuration are rejected before any connection", async () => {
  const m = mock();
  for (const change of [
    { password: "short" },
    { email: "asoom@staff.asoom.internal" },
    { name: "" },
  ])
    await assert.rejects(() =>
      setupOwner({ ...input, ...change }, env, m.makeClient),
    );
  for (const change of [
    { NEXT_PUBLIC_SUPABASE_URL: "http://example.com" },
    { SUPABASE_SERVICE_ROLE_KEY: "" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://example.com/?secret=x" },
  ])
    await assert.rejects(() =>
      setupOwner(input, { ...env, ...change }, m.makeClient),
    );
  assert.equal(m.calls.length, 0);
});
