import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import {
  applyMigrations,
  readMigrations,
  databaseConfig,
} from "../scripts/migrate-database.mjs";

async function fixture() {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
  create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      // PGlite has one connection and no advisory lock functions. Production pg owns a session lock.
      if (sql.includes("pg_advisory_")) return { rows: [] };
      if (params || /^\s*(select|insert into asoom_private)/i.test(sql))
        return db.query(sql, params);
      await db.exec(sql);
      return { rows: [] };
    },
  };
  return { db, client };
}
test("all actual migrations run once, keep records on update, protect history, and roll back failed SQL and ledger atomically", async () => {
  const { db, client } = await fixture();
  try {
    const migrations = readMigrations();
    const result = await applyMigrations(client, migrations);
    assert.equal(result.applied.length, migrations.length);
    await db.exec(
      "insert into public.customers(name,phone) values('محفوظ','967777777777')",
    );
    assert.deepEqual((await applyMigrations(client, migrations)).applied, []);
    assert.equal((await db.query("select name from customers")).rows.length, 1);
    await assert.rejects(() =>
      applyMigrations(client, [
        { ...migrations[0], checksum: "changed" },
        ...migrations.slice(1),
      ]),
    );
    await assert.rejects(() =>
      applyMigrations(client, [
        ...migrations,
        {
          name: "005_fails.sql",
          checksum: "test",
          sql: "create table public.partial_test(id int);select * from absent_table_for_test;",
        },
      ]),
    );
    assert.equal(
      (
        await db.query<{ table: string | null }>(
          "select to_regclass('public.partial_test') as table",
        )
      ).rows[0].table,
      null,
    );
    assert.equal(
      (await db.query("select * from asoom_private.schema_migrations")).rows
        .length,
      migrations.length,
    );
    const next = {
      name: "005_valid.sql",
      checksum: "valid",
      sql: "alter table public.customers add column retained_note text",
    };
    assert.equal(
      (await applyMigrations(client, [...migrations, next])).applied.length,
      1,
    );
    assert.equal((await db.query("select name from customers")).rows.length, 1);
    await db.exec("set role anon");
    await assert.rejects(() =>
      db.query("select * from asoom_private.schema_migrations"),
    );
  } finally {
    await db.close();
  }
});
test("existing manually applied prefix needs explicit baseline, then only remaining SQL runs", async () => {
  const { db, client } = await fixture();
  try {
    const migrations = readMigrations();
    await db.exec(migrations[0].sql);
    await db.exec(
      "insert into customers(name,phone) values('قديم','967777777777')",
    );
    await assert.rejects(
      () => applyMigrations(client, migrations),
      /untracked/,
    );
    await applyMigrations(client, migrations.slice(0, 1), { baseline: true });
    assert.equal(
      (await applyMigrations(client, migrations)).applied.length,
      migrations.length - 1,
    );
    assert.equal((await db.query("select * from customers")).rows.length, 1);
  } finally {
    await db.close();
  }
});
test("destination requires explicit matching host, verified TLS and backup confirmation", () => {
  const env = {
    SUPABASE_DB_URL:
      "postgresql://postgres:private@example.supabase.co:5432/postgres",
    SUPABASE_DATABASE_HOST: "example.supabase.co",
    DATABASE_BACKUP_CONFIRMED: "true",
  };
  assert.equal(databaseConfig(env).ssl.rejectUnauthorized, true);
  for (const change of [
    { SUPABASE_DATABASE_HOST: "wrong" },
    { DATABASE_BACKUP_CONFIRMED: "false" },
    { SUPABASE_DB_URL: env.SUPABASE_DB_URL + "?sslmode=disable" },
    { SUPABASE_DB_URL: env.SUPABASE_DB_URL.replace(":5432", ":6543") },
  ])
    assert.throws(() => databaseConfig({ ...env, ...change }));
});

test("both workflows retain encrypted backup before migration and stop the deploy on failure", async () => {
  const { readFileSync } = await import("node:fs");
  const { parse } = await import("yaml");
  const deploy = parse(readFileSync(".github/workflows/deploy.yml", "utf8"));
  const initial = parse(
    readFileSync(".github/workflows/database-setup.yml", "utf8"),
  );
  for (const workflow of [deploy, initial]) {
    const job = Object.values(workflow.jobs)[0] as {
      steps: {
        name?: string;
        run?: string;
        uses?: string;
        env?: Record<string, string>;
        with?: Record<string, unknown>;
        "continue-on-error"?: boolean;
      }[];
    };
    const backup = job.steps.findIndex((step) =>
      step.run?.includes("bash scripts/pre-migration-backup.sh"),
    );
    const artifact = job.steps.findIndex(
      (step) => step.uses === "actions/upload-artifact@v4",
    );
    const migrate = job.steps.findIndex(
      (step) => step.run === "npm run db:migrate",
    );
    assert.ok(backup >= 0 && artifact > backup && migrate > artifact);
    assert.equal(job.steps[artifact].with?.["if-no-files-found"], "error");
    assert.ok(!job.steps.some((step) => step["continue-on-error"]));
    assert.equal(workflow.concurrency.group, "asoom-production-deploy-hook");
  }
  assert.match(initial.jobs.setup.if, /refs\/heads\/main/);
  assert.match(initial.jobs.setup.if, /SETUP/);
});

test("configuration errors identify the missing field without echoing private connection values", () => {
  for (const [env, field] of [
    [{}, "SUPABASE_DB_URL"],
    [
      { SUPABASE_DB_URL: "postgresql://user:PRIVATE_SECRET@db.test/postgres" },
      "SUPABASE_DATABASE_HOST",
    ],
    [
      {
        SUPABASE_DB_URL: "postgresql://user:PRIVATE_SECRET@db.test/postgres",
        SUPABASE_DATABASE_HOST: "wrong.test",
      },
      "does not match",
    ],
  ] as const) {
    assert.throws(
      () => databaseConfig(env),
      (error) => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes(field));
        assert.doesNotMatch(error.message, /PRIVATE_SECRET|db.test|wrong.test/);
        return true;
      },
    );
  }
});

test("011 releases already-deleted usernames on upgrade without touching Auth users or historical profiles", async () => {
  const { db, client } = await fixture();
  try {
    const migrations = readMigrations();
    const before011 = migrations.filter((m) => m.name < "011_");
    await applyMigrations(client, before011);
    const oldId = crypto.randomUUID(),
      newId = crypto.randomUUID();
    await db.query("insert into auth.users(id) values($1),($2)", [
      oldId,
      newId,
    ]);
    await db.query(
      "insert into profiles(id,name,username,active,deleted_at) values($1,'اسم تاريخي','reusable',false,now())",
      [oldId],
    );
    await assert.rejects(() =>
      db.query(
        "insert into profiles(id,name,username) values($1,'جديد','reusable')",
        [newId],
      ),
    );
    const before = (
      await db.query("select * from profiles where id=$1", [oldId])
    ).rows[0];
    await applyMigrations(client, migrations);
    await db.query(
      "insert into profiles(id,name,username) values($1,'جديد','REUSABLE')",
      [newId],
    );
    assert.deepEqual(
      (await db.query("select * from profiles where id=$1", [oldId])).rows[0],
      before,
    );
    assert.equal((await db.query("select id from auth.users")).rows.length, 2);
    assert.deepEqual(
      (
        await db.query(
          "select id from profiles where lower(username)='reusable' and deleted_at is null",
        )
      ).rows,
      [{ id: newId }],
    );
  } finally {
    await db.close();
  }
});
