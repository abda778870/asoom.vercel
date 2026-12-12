import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import {
  ORIGINAL_SUPABASE_REF,
  validateOperationsPostgresConfig,
  postgresOperationsDatabase,
  type OperationsPgPool,
} from "../src/lib/operations/postgres";
import { verifyProductionSchemaSource } from "../scripts/verify-production-schema-source.mjs";
import { verifyPermanentRestore } from "../scripts/verify-permanent-data-restore.mjs";
import { authenticateOriginalOperations } from "../src/lib/operations/production-auth";

const config = (url: string): NodeJS.ProcessEnv => ({
  NODE_ENV: "test",
  NEXT_PUBLIC_SUPABASE_URL: `https://${ORIGINAL_SUPABASE_REF}.supabase.co`,
  ASOOM_OPERATIONS_DATABASE_URL: url,
});
const direct = `postgresql://postgres:synthetic-fixture@db.${ORIGINAL_SUPABASE_REF}.supabase.co:5432/postgres`;
test("production configuration accepts only original project and strict TLS-compatible URLs", () => {
  assert.ok(validateOperationsPostgresConfig(config(direct)));
  assert.ok(
    validateOperationsPostgresConfig(
      config(
        `postgresql://postgres.${ORIGINAL_SUPABASE_REF}:synthetic-fixture@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
      ),
    ),
  );
  for (const url of [
    direct + "?sslmode=disable",
    direct + "#injection",
    direct.replace(ORIGINAL_SUPABASE_REF, "another-project"),
    direct.replace("5432", "1234"),
    direct.replace("/postgres", "/other"),
    direct.replace("postgres:synthetic-fixture@", "postgres:@"),
    "http://localhost/",
  ]) {
    assert.throws(
      () => validateOperationsPostgresConfig(config(url)),
      /^Error: OPERATIONS_DATABASE_CONFIGURATION_INVALID$/,
    );
  }
  assert.throws(() =>
    validateOperationsPostgresConfig({
      ...config(direct),
      NEXT_PUBLIC_SUPABASE_URL: "https://other.supabase.co",
    }),
  );
});

test("pooled adapter never runs DDL on construction and pins transaction-local settings, rollback and release", async () => {
  const db = new PGlite();
  const trace: string[] = [];
  const released: (boolean | Error | undefined)[] = [];
  const pool: OperationsPgPool = {
    async connect() {
      return {
        async query(sql, params) {
          trace.push(sql);
          if (/^(begin|commit|rollback|set local)/i.test(sql)) {
            await db.exec(sql);
            return { rows: [] };
          }
          return db.query(sql, params);
        },
        release(error) {
          released.push(error);
        },
      };
    },
    end: () => db.close(),
  };
  const adapter = postgresOperationsDatabase(pool);
  assert.equal(trace.length, 0);
  // TEST fixture only; production factory deliberately does not create schema or seed workspace.
  await db.exec(
    "create schema asoom_operations;create table asoom_operations.values_fixture(id int primary key,value text)",
  );
  try {
    await adapter.transaction(async (tx) => {
      await tx.query("insert into values_fixture values($1,$2)", [
        1,
        "committed",
      ]);
      assert.equal(
        (
          await tx.query<{ path: string }>(
            "select current_setting('search_path') path",
          )
        ).rows[0].path,
        "asoom_operations, pg_catalog",
      );
    });
    await assert.rejects(
      () =>
        adapter.transaction(async (tx) => {
          await tx.query("insert into values_fixture values($1,$2)", [
            2,
            "rolled-back",
          ]);
          throw new Error("EXPECTED_TEST_FAILURE");
        }),
      /EXPECTED_TEST_FAILURE/,
    );
    assert.deepEqual(
      (await adapter.query("select * from values_fixture order by id")).rows,
      [{ id: 1, value: "committed" }],
    );
    assert.ok(trace.includes("rollback"));
    assert.equal(released.length, 3);
    assert.deepEqual(released, [false, false, false]);
    assert.equal(
      trace.filter(
        (x) => x === "set local search_path to asoom_operations,pg_catalog",
      ).length,
      3,
    );
    assert.equal(
      trace.some((x) => /seed|create table|create schema/i.test(x)),
      false,
    );
  } finally {
    await adapter.close();
  }
});

test("pool discards poisoned connection if rollback fails, preserving original error", async () => {
  let released: boolean | Error | undefined;
  const adapter = postgresOperationsDatabase({
    async connect() {
      return {
        async query(sql) {
          if (sql === "rollback") throw Error("ROLLBACK_FAILURE");
          return { rows: [] };
        },
        release(error) {
          released = error;
        },
      };
    },
    async end() {},
  });
  await assert.rejects(
    () =>
      adapter.transaction(async () => {
        throw Error("ORIGINAL_FAILURE");
      }),
    /ORIGINAL_FAILURE/,
  );
  assert.equal(released, true);
});

test("auth primitive rejects local preview cookies without contacting Supabase", async () => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${ORIGINAL_SUPABASE_REF}.supabase.co`;
  try {
    await assert.rejects(
      () =>
        authenticateOriginalOperations(
          new Request("https://example.invalid/api/operations/workspace", {
            headers: { cookie: "asoom_local_operations=synthetic" },
          }),
        ),
      /UNAUTHORIZED/,
    );
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous;
  }
});

test("original 001-011 sources reconstruct the read-only public schema catalog fingerprint exactly", async () => {
  const result = await verifyProductionSchemaSource();
  assert.equal(result.status, "PASS");
  assert.equal(result.local.md5, "31543d4baf4e24b1466cbdabca10519b");
});

test("backup verifier rejects output outside new local recovery directory before reading private data", async () => {
  for (const output of [
    "/tmp/live",
    "backups/production-recovery",
    "backups/restored-test/nested",
  ]) {
    await assert.rejects(
      () =>
        verifyPermanentRestore({
          payload: "absent",
          schema: "absent",
          constraints: "absent",
          output,
          sha256: "0".repeat(64),
        }),
      /NEW_LOCAL_RESTORE_DIRECTORY_REQUIRED/,
    );
  }
});

test("existing Vercel Postgres integration is reused while sslmode never overrides verified TLS", () => {
  const env = {
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: `https://${ORIGINAL_SUPABASE_REF}.supabase.co`,
    POSTGRES_URL: direct + "?sslmode=require",
  } as NodeJS.ProcessEnv;
  assert.equal(
    validateOperationsPostgresConfig(env).connectionString.includes("sslmode"),
    false,
  );
  assert.ok(
    validateOperationsPostgresConfig({
      ...env,
      POSTGRES_URL: undefined,
      SUPABASE_DB_URL: direct,
    }),
  );
  assert.throws(() =>
    validateOperationsPostgresConfig({
      ...env,
      POSTGRES_URL: direct + "?sslmode=disable",
    }),
  );
  assert.throws(() =>
    validateOperationsPostgresConfig({
      ...env,
      POSTGRES_URL: direct + "?sslmode=require&options=unsafe",
    }),
  );
});

test("existing Supabase pooler tracking is discarded, TLS overrides remain forbidden and only validated original candidates are selected", () => {
  const env = {
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: `https://${ORIGINAL_SUPABASE_REF}.supabase.co`,
    POSTGRES_URL: direct + "?sslmode=require&supa=base-pooler.x",
  } satisfies NodeJS.ProcessEnv;
  assert.equal(validateOperationsPostgresConfig(env).connectionString, direct);
  assert.equal(
    validateOperationsPostgresConfig({
      ...env,
      POSTGRES_URL: direct.replace(ORIGINAL_SUPABASE_REF, "wrong-project"),
      SUPABASE_DB_URL: direct,
    }).connectionString,
    direct,
  );
  assert.throws(() =>
    validateOperationsPostgresConfig({
      ...env,
      ASOOM_OPERATIONS_DATABASE_URL: direct.replace(
        ORIGINAL_SUPABASE_REF,
        "wrong-project",
      ),
    }),
  );
  for (const query of [
    "?supa=base-pooler.x&sslmode=disable",
    "?supa=base-pooler.x&supa=base-pooler.x",
    "?sslmode=require&sslmode=disable",
    "?supa=unknown",
    "?sslcert=evil",
  ])
    assert.throws(() =>
      validateOperationsPostgresConfig({
        ...env,
        POSTGRES_URL: direct + query,
      }),
    );
});

test("official Supabase production trust anchors are valid self-signed CA certificates", async () => {
  const { X509Certificate } = await import("node:crypto");
  const { supabaseProductionCa } =
    await import("../src/lib/operations/supabase-ca");
  assert.equal(supabaseProductionCa.length, 2);
  for (const pem of supabaseProductionCa) {
    const ca = new X509Certificate(pem);
    assert.equal(ca.ca, true);
    assert.equal(ca.verify(ca.publicKey), true);
    assert.match(ca.subject, /Supabase/);
    assert.ok(Date.parse(ca.validFrom) < Date.now());
    assert.ok(Date.parse(ca.validTo) > Date.now());
  }
});
