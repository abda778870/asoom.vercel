// Reconstruct ORIGINAL public schema offline and compare with the read-only live catalog fingerprint.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
export async function rebuildOriginalPublicSchema(db) {
  const files = (await readdir("supabase/migrations"))
    .filter((name) => /^(00[1-9]|01[01])_.*\.sql$/.test(name))
    .sort();
  assert.equal(files.length, 11);
  for (const file of files)
    await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  await db.exec(
    await readFile("scripts/sql/original-schema-offline-grants.sql", "utf8"),
  );
  return files;
}
export async function verifyProductionSchemaSource() {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create schema storage;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
    const files = await rebuildOriginalPublicSchema(db);
    const sql = await readFile(
      "scripts/sql/production-schema-fingerprint.sql",
      "utf8",
    );
    const local = (await db.query(sql)).rows[0].schema_fingerprint;
    const expected = JSON.parse(
      await readFile(
        "reports/ASOOM-FINAL-DEPLOYMENT-001/original-schema-fingerprint.json",
        "utf8",
      ),
    );
    const differences = {};
    for (const kind of ["tables", "functions"]) {
      differences[kind] = [
        ...new Set([
          ...Object.keys(local[kind]),
          ...Object.keys(expected[kind]),
        ]),
      ].filter((key) => local[kind][key] !== expected[kind][key]);
    }
    differences.policies = local.policies !== expected.policies;
    return {
      status: local.md5 === expected.md5 ? "PASS" : "DRIFT",
      sourceMigrations: files,
      local,
      expectedMd5: expected.md5,
      differences,
      scope:
        "Offline reconstruction/comparison of public application schema, not Supabase-managed Auth/Storage service configuration.",
    };
  } finally {
    await db.close();
  }
}
if (process.argv[1]?.endsWith("verify-production-schema-source.mjs")) {
  verifyProductionSchemaSource()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (result.status !== "PASS") process.exitCode = 1;
    })
    .catch(() => {
      console.error("OFFLINE_SCHEMA_VERIFICATION_FAILED");
      process.exitCode = 1;
    });
}
