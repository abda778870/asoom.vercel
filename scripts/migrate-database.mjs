import pg from "pg";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** @param {string} directory */
export function readMigrations(directory = "supabase/migrations") {
  return readdirSync(directory)
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort()
    .map((name) => {
      const sql = readFileSync(`${directory}/${name}`, "utf8");
      // Existing files own their transaction. Strip exactly that wrapper so each migration
      // and its ledger entry commit together. Nested/manual transaction control is refused.
      if (
        !/^\s*(?:--[^\n]*\n\s*)*begin;/i.test(sql) ||
        !/commit;\s*$/i.test(sql)
      )
        throw new Error("Unsupported migration transaction wrapper.");
      const body = sql
        .replace(/^(\s*(?:--[^\n]*\n\s*)*)begin;/i, "$1")
        .replace(/commit;\s*$/i, "");
      if (/^\s*(begin|commit|rollback)\s*;/im.test(body))
        throw new Error("Nested migration transactions are not supported.");
      return {
        name,
        checksum: createHash("sha256").update(sql).digest("hex"),
        sql: body,
      };
    });
}

/** Minimal query interface shared with PostgreSQL-compatible integration tests.
 * @param {{query: (sql:string,params?:any[])=>Promise<any>}} client
 * @param {ReturnType<typeof readMigrations>} migrations
 * @param {{baseline?:boolean}} options */
export async function applyMigrations(
  client,
  migrations = readMigrations(),
  { baseline = false } = {},
) {
  await client.query("select pg_advisory_lock(731904821)");
  try {
    await client.query("create schema if not exists asoom_private");
    await client.query(
      "revoke all on schema asoom_private from public,anon,authenticated",
    );
    await client.query(
      "create table if not exists asoom_private.schema_migrations(name text primary key,checksum text not null,applied_at timestamptz not null default now())",
    );
    await client.query(
      "revoke all on asoom_private.schema_migrations from public,anon,authenticated",
    );
    const rows = (
      await client.query(
        "select name,checksum from asoom_private.schema_migrations order by name",
      )
    ).rows;
    if (
      rows.some(
        /** @param {{name:string,checksum:string}} row */ (row) =>
          !migrations.some(
            (m) => m.name === row.name && m.checksum === row.checksum,
          ),
      )
    )
      throw new Error(
        "Migration history differs from repository. Never edit applied SQL files.",
      );
    const applied = new Set(
      rows.map(/** @param {{name:string}} row */ (row) => row.name),
    );
    // History must be an ordered prefix, not a hole that could run older SQL later.
    if (migrations.slice(0, rows.length).some((m) => !applied.has(m.name)))
      throw new Error("Migration history has a gap.");
    const pending = migrations.filter((m) => !applied.has(m.name));
    const existing = (
      await client.query(
        "select to_regclass('public.profiles') is not null as present",
      )
    ).rows[0].present;
    if (!rows.length && existing) {
      if (!baseline)
        throw new Error(
          "Existing untracked schema detected. Review which SQL files were applied; explicit baseline is required. No application data changed.",
        );
      // Baseline is only allowed for an explicitly reviewed prefix, never an inferred version.
      await client.query("begin");
      try {
        for (const m of migrations)
          await client.query(
            "insert into asoom_private.schema_migrations(name,checksum) values($1,$2)",
            [m.name, m.checksum],
          );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
      return { applied: [], baseline: true };
    }
    if (baseline)
      throw new Error(
        "Baseline requires an existing schema with no ledger. It never runs SQL.",
      );
    for (const m of pending) {
      await client.query("begin");
      try {
        await client.query("set local lock_timeout='15s'");
        await client.query("set local statement_timeout='120s'");
        await client.query(m.sql);
        await client.query(
          "insert into asoom_private.schema_migrations(name,checksum) values($1,$2)",
          [m.name, m.checksum],
        );
        await client.query("commit");
      } catch {
        await client.query("rollback");
        throw new Error(
          `Migration ${m.name} failed and was rolled back. Earlier successful migrations remain recorded. Deployment must stop.`,
        );
      }
    }
    return { applied: pending.map((m) => m.name), baseline: false };
  } finally {
    await client.query("select pg_advisory_unlock(731904821)");
  }
}

export class DatabaseConfigurationError extends Error {}
/** @param {Record<string,string|undefined>} env */
export function databaseConfig(env = process.env) {
  if (!env.SUPABASE_DB_URL?.trim())
    throw new DatabaseConfigurationError(
      "Missing GitHub Actions secret SUPABASE_DB_URL. Add the PostgreSQL connection URL privately, not the public project URL.",
    );
  if (!env.SUPABASE_DATABASE_HOST?.trim())
    throw new DatabaseConfigurationError(
      "Missing GitHub Actions repository VARIABLE SUPABASE_DATABASE_HOST. Add the hostname under Variables, not Secrets.",
    );
  let url;
  try {
    url = new URL(env.SUPABASE_DB_URL.trim());
  } catch {
    throw new DatabaseConfigurationError(
      "SUPABASE_DB_URL is not a valid PostgreSQL URL. No secret value logged.",
    );
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.username ||
    !url.password ||
    !url.hostname ||
    !url.pathname.slice(1) ||
    url.search ||
    url.hash
  )
    throw new DatabaseConfigurationError(
      "SUPABASE_DB_URL must be a direct/session PostgreSQL URL with database credentials, without query/fragment. Replace password placeholders privately and URL-encode special password characters.",
    );
  if (url.port === "6543")
    throw new DatabaseConfigurationError(
      "Transaction pooler port 6543 is unsupported. Select Session pooler or Direct connection.",
    );
  if (url.hostname !== env.SUPABASE_DATABASE_HOST.trim())
    throw new DatabaseConfigurationError(
      "SUPABASE_DATABASE_HOST does not match the hostname in the connection secret. Do not include username, password, port or protocol in this repository Variable.",
    );
  if (env.DATABASE_BACKUP_CONFIRMED !== "true")
    throw new DatabaseConfigurationError(
      "Confirmed encrypted pre-migration backup is required. Do not bypass this check without a verified backup.",
    );
  return {
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
  };
}
async function main() {
  const config = databaseConfig();
  const all = readMigrations();
  const baseline = process.argv.find((arg) =>
    arg.startsWith("--baseline-through="),
  );
  const name = baseline?.split("=")[1];
  if (baseline && !all.some((m) => m.name === name))
    throw new Error(
      "Specify the exact last manually applied migration filename after --baseline-through=.",
    );
  const selected = baseline
    ? all.slice(0, all.findIndex((m) => m.name === name) + 1)
    : all;
  const client = new pg.Client(config);
  client.on("error", () => {});
  try {
    await client.connect();
    const result = await applyMigrations(client, selected, {
      baseline: Boolean(baseline),
    });
    console.log(
      result.baseline
        ? "Reviewed migration prefix recorded; no application SQL executed."
        : `Database ready: ${result.applied.length} new migrations committed.`,
    );
  } finally {
    await client.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    if (error instanceof DatabaseConfigurationError)
      console.error(error.message);
    else
      console.error(
        "Database migration stopped. Check configuration, reviewed migration history and SQL against a separate test database. No connection strings or database errors were logged. Do not reset/delete tables to retry.",
      );
    process.exitCode = 1;
  });
