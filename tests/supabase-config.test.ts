import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSupabaseConfig } from "../src/lib/supabase-config";

const url = "https://project.supabase.co";
const publishable = "sb_publishable_test-only-not-a-live-key";

test("missing or partial connection always blocks the workspace; no local fallback", () => {
  assert.equal(resolveSupabaseConfig(undefined, undefined).mode, "invalid");
  assert.equal(resolveSupabaseConfig(" ", " ").mode, "invalid");
  for (const [u, k] of [
    [url, undefined],
    [undefined, publishable],
  ]) {
    const config = resolveSupabaseConfig(u, k);
    assert.equal(config.mode, "invalid");
    assert.match(config.error!, /غير مكتمل/);
  }
});

test("HTTP project origins and publishable/legacy anon keys work with whitespace trimmed", () => {
  const legacy = `e30.${Buffer.from(JSON.stringify({ role: "anon" })).toString("base64url")}.test`;
  for (const key of [publishable, legacy]) {
    assert.deepEqual(resolveSupabaseConfig(` ${url}/ `, ` ${key} `), {
      mode: "cloud",
      error: null,
      url,
      key,
    });
  }
  assert.equal(
    resolveSupabaseConfig("http://127.0.0.1:54321", publishable).mode,
    "cloud",
  );
});

test("PostgreSQL and malformed URLs produce safe actionable errors, never a client construction crash", () => {
  for (const value of [
    "postgresql://private:password@db.test/postgres",
    "not-a-url",
    `[${url}](${url})`,
    `${url}/rest/v1`,
    `${url}?secret=private-value`,
    "https://name:private-password@db.test",
  ]) {
    const config = resolveSupabaseConfig(value, publishable);
    assert.equal(config.mode, "invalid");
    assert.match(config.error!, /NEXT_PUBLIC_SUPABASE_URL/);
    assert.ok(!config.error!.includes(value));
    assert.doesNotMatch(config.error!, /private-password|private-value/);
  }
});

test("privileged keys and pasted connection strings cannot activate the browser workspace", () => {
  const service = `e30.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.test`;
  for (const key of [
    "sb_secret_DO-NOT-EXPOSE",
    service,
    "postgresql://private@db/postgres",
    "key with spaces",
  ]) {
    const config = resolveSupabaseConfig(url, key);
    assert.equal(config.mode, "invalid");
    assert.match(config.error!, /NEXT_PUBLIC_SUPABASE_ANON_KEY/);
    assert.ok(!config.error!.includes(key));
  }
});
