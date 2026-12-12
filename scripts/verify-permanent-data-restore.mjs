// Offline-only typed restoration of an authenticated, decrypted backup. No live clients.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, mkdir, lstat, access } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { rebuildOriginalPublicSchema } from "./verify-production-schema-source.mjs";
export async function verifyPermanentRestore({
  payload,
  schema,
  constraints,
  output,
  sha256,
}) {
  if (process.env.VERCEL || process.env.VERCEL_ENV === "production")
    throw Error("LIVE_RESTORE_FORBIDDEN");
  const root = resolve("backups");
  const target = resolve(output);
  if (
    !target.startsWith(root + sep) ||
    !/^restored-[A-Za-z0-9_-]+$/.test(target.slice(root.length + 1))
  )
    throw Error("NEW_LOCAL_RESTORE_DIRECTORY_REQUIRED");
  await mkdir(root, { recursive: true });
  if ((await lstat(root)).isSymbolicLink()) throw Error("SYMLINK_FORBIDDEN");
  try {
    await access(target);
    throw Error("OUTPUT_ALREADY_EXISTS");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const bytes = await readFile(payload);
  if (
    !/^[a-f0-9]{64}$/.test(sha256) ||
    createHash("sha256").update(bytes).digest("hex") !== sha256
  )
    throw Error("PLAINTEXT_HASH_MISMATCH");
  const backup = JSON.parse(bytes.toString());
  if (
    backup.format !== "ASOOM-ENCRYPTED-PERMANENT-DATA" ||
    backup.version !== 1
  )
    throw Error("BACKUP_FORMAT");
  await mkdir(target, { mode: 0o700 });
  const db = new PGlite(target);
  const restored = {};
  try {
    // Managed tables preserve all stored Auth/Storage fields. No service configuration is inferred.
    const managed = (await readFile(schema, "utf8"))
      .split(";")
      .filter((s) =>
        /create (?:schema (?:auth|storage)|type storage\.|table (?:auth|storage)\.)/i.test(
          s,
        ),
      );
    await db.exec(managed.join(";") + ";");
    await db.exec(`create role anon;create role authenticated;create role service_role;
      alter table auth.users add primary key(id);
      alter table storage.buckets add primary key(id);
      alter table storage.buckets alter column type set default 'STANDARD';
      alter table storage.buckets alter column versioning_status set default 'DISABLED';
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
    const sourceMigrations = await rebuildOriginalPublicSchema(db);
    const schemaSql = await readFile(
      "scripts/sql/production-schema-fingerprint.sql",
      "utf8",
    );
    const actualSchema = (await db.query(schemaSql)).rows[0].schema_fingerprint;
    const expectedSchema = JSON.parse(
      await readFile(
        "reports/ASOOM-FINAL-DEPLOYMENT-001/original-schema-fingerprint.json",
        "utf8",
      ),
    );
    assert.equal(
      actualSchema.md5,
      expectedSchema.md5,
      "PUBLIC_SCHEMA_MISMATCH",
    );
    // These are ONLY the three synthetic seed rows just created by legacy migrations in this NEW
    // offline directory. No remote connection exists and no historical rows have been inserted yet.
    await db.exec(
      "delete from public.departments;delete from storage.buckets;",
    );
    await db.transaction(async (tx) => {
      const dependencyOrder = [
        "auth.users",
        "auth.identities",
        "public.profiles",
        "public.customers",
        "public.departments",
        "public.orders",
        "public.payments",
        "public.activities",
        "public.integration_settings",
        "public.media_archive",
      ];
      const rank = (table) => {
        const n = dependencyOrder.indexOf(table);
        return n < 0 ? 100 : n;
      };
      for (const [table, rows] of Object.entries(backup.tables).sort(
        ([a], [b]) => rank(a) - rank(b),
      )) {
        if (
          !Array.isArray(rows) ||
          !/^(public|auth|storage)\.[a-z_][a-z0-9_]*$/.test(table)
        )
          throw Error("TABLE_FORMAT");
        if (!rows.length) continue;
        await tx.query(
          `insert into ${table} overriding system value select * from jsonb_populate_recordset(null::${table},$1::jsonb)`,
          [JSON.stringify(rows)],
        );
        const result = await tx.query(
          `select count(*)::integer n,coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb)=$1::jsonb equal from ${table} t`,
          [JSON.stringify(rows)],
        );
        assert.equal(result.rows[0].n, rows.length, "ROW_COUNT_MISMATCH");
        assert.equal(result.rows[0].equal, true, "ROW_VALUE_MISMATCH");
        restored[table] = rows.length;
      }
      const managedConstraints = (await readFile(constraints, "utf8"))
        .split("\n")
        .filter(
          (s) =>
            /^alter table (auth|storage)\./.test(s) &&
            !s.startsWith("alter table auth.users add constraint users_pkey") &&
            !s.startsWith(
              "alter table storage.buckets add constraint buckets_pkey",
            ),
        );
      await tx.exec(managedConstraints.join("\n"));
      // Restore the identity high-water mark before any NEW local order could be created.
      const counters = JSON.parse(
        await readFile(
          "reports/ASOOM-FINAL-DEPLOYMENT-001/original-recovery-metadata.json",
          "utf8",
        ),
      );
      assert.equal(
        counters.projectRef,
        backup.projectRef,
        "SEQUENCE_PROJECT_MISMATCH",
      );
      const sequence = counters.sequenceState.find(
        (s) => s.schema === "public" && s.name === "orders_number_seq",
      );
      assert.ok(
        sequence &&
          Number.isSafeInteger(sequence.lastValue) &&
          sequence.lastValue >= 1000,
        "SEQUENCE_STATE_MISSING",
      );
      await tx.query(
        "select setval(pg_get_serial_sequence('public.orders','number'),greatest($1::bigint,coalesce((select max(number) from public.orders),1000)),true)",
        [sequence.lastValue],
      );
    });
    await db.exec("grant usage on schema auth to authenticated");
    let activeProfilesVerified = 0;
    for (const profile of backup.tables["public.profiles"].filter(
      (p) => p.active && !p.deleted_at,
    )) {
      await db.transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [
          profile.id,
        ]);
        await tx.exec("set local role authenticated");
        const app = (await tx.query("select public.load_app() body")).rows[0]
          .body;
        assert.equal(
          app.profile.id,
          profile.id,
          "RESTORED_PROFILE_RPC_MISMATCH",
        );
        if (
          profile.role !== "admin" &&
          !profile.permissions.workAdmin &&
          !profile.permissions.profit
        ) {
          assert.ok(
            app.data.orders.every((order) => order.cost === null),
            "STAFF_COST_PRIVACY_MISMATCH",
          );
        }
      });
      activeProfilesVerified++;
    }
    let directTableReadDenied = false;
    try {
      await db.transaction(async (tx) => {
        await tx.exec("set local role authenticated");
        await tx.query("select * from public.orders");
      });
    } catch (error) {
      if (error.code === "42501") directTableReadDenied = true;
      else throw error;
    }
    assert.equal(directTableReadDenied, true, "DIRECT_TABLE_ACCESS_NOT_DENIED");
    return {
      status: "PASS",
      sourceProject: backup.projectRef,
      restoredActiveProfileRpcChecks: activeProfilesVerified,
      directTableReadDenied,
      tablesInEncryptedSnapshot: Object.keys(backup.tables).length,
      nonemptyTablesRestoredAndCompared: Object.keys(restored).length,
      rows: restored,
      allStoredFieldsMatch: true,
      constraintsValidated: true,
      publicSchemaMatchesOriginalFingerprint: actualSchema.md5,
      sourceMigrations,
      excludedTransientTables: backup.excludedTransientTables,
      scope:
        "Data recovery to a NEW offline database, including all stored Auth hashes/identities, encrypted Telegram settings, and the reconstructed original public tables/defaults/indexes/functions/grants/RLS. Not a Supabase Auth service-login test or native pg_dump. Empty managed Auth/Storage tables and full service configuration are not rebuilt; Telegram file bytes are external, not included.",
    };
  } finally {
    await db.close();
  }
}
if (process.argv[1]?.endsWith("verify-permanent-data-restore.mjs")) {
  const args = process.argv.slice(2);
  if (args.length !== 10)
    throw Error(
      "Usage: --payload FILE --schema FILE --constraints FILE --output backups/restored-NAME --sha256 SHA256",
    );
  const input = {};
  for (let i = 0; i < args.length; i += 2)
    input[args[i].replace(/^--/, "")] = args[i + 1];
  verifyPermanentRestore(input)
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch(() => {
      // Driver exceptions may contain private rows, SQL parameters or password hashes.
      console.error("OFFLINE_RESTORE_VERIFICATION_FAILED");
      process.exitCode = 1;
    });
}
