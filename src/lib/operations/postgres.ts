import { rootCertificates } from "node:tls";
import { supabaseProductionCa } from "./supabase-ca";
import type { OperationsDatabase, OperationsQuery } from "./database";

export const ORIGINAL_SUPABASE_REF = "iehqujvrtdrcyjkzvtmz";
const SEARCH_PATH = "asoom_operations,pg_catalog";

/** Fail closed before opening a socket; never return connection details in an error. */
function validateCandidate(env: NodeJS.ProcessEnv, value: string) {
  try {
    const service = new URL(env.NEXT_PUBLIC_SUPABASE_URL || "");
    const connection = new URL(value);
    const options = [...connection.searchParams.entries()];
    if (
      options.some(([key, value]) =>
        key === "sslmode"
          ? !["require", "verify-ca", "verify-full"].includes(value)
          : key !== "supa" || value !== "base-pooler.x",
      ) ||
      new Set(options.map(([key]) => key)).size !== options.length
    )
      throw Error();
    // pg's sslmode parser can override Pool.ssl; remove it and enforce verified TLS explicitly below.
    connection.search = "";
    const direct =
      connection.hostname === `db.${ORIGINAL_SUPABASE_REF}.supabase.co`;
    const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(
      connection.hostname,
    );
    const user = decodeURIComponent(connection.username);
    if (
      service.origin !== `https://${ORIGINAL_SUPABASE_REF}.supabase.co` ||
      !["", "/"].includes(service.pathname) ||
      service.username ||
      service.password ||
      service.search ||
      service.hash ||
      !["postgres:", "postgresql:"].includes(connection.protocol) ||
      !(direct || (pooler && user.endsWith(`.${ORIGINAL_SUPABASE_REF}`))) ||
      (direct &&
        !["postgres", `postgres.${ORIGINAL_SUPABASE_REF}`].includes(user)) ||
      !connection.password ||
      connection.pathname !== "/postgres" ||
      connection.search ||
      connection.hash ||
      (connection.port && !["5432", "6543"].includes(connection.port))
    )
      throw Error();
    return { connectionString: connection.toString() };
  } catch {
    throw new Error("OPERATIONS_DATABASE_CONFIGURATION_INVALID");
  }
}

/** Reuse only a strictly validated original-project candidate; explicit overrides never fall back. */
export function validateOperationsPostgresConfig(env: NodeJS.ProcessEnv) {
  const values = env.ASOOM_OPERATIONS_DATABASE_URL
    ? [env.ASOOM_OPERATIONS_DATABASE_URL]
    : [
        env.POSTGRES_URL,
        env.SUPABASE_DB_URL,
        env.POSTGRES_URL_NON_POOLING,
      ].filter((value): value is string => Boolean(value));
  for (const value of values) {
    try {
      return validateCandidate(env, value);
    } catch {
      /* Try the next existing integration value, never another project. */
    }
  }
  throw Error("OPERATIONS_DATABASE_CONFIGURATION_INVALID");
}
/** Shape-only diagnostics: never hostnames, usernames, passwords, query values, tokens or connection strings. */
export function operationsConnectionShapes(env: NodeJS.ProcessEnv) {
  return [
    "ASOOM_OPERATIONS_DATABASE_URL",
    "POSTGRES_URL",
    "SUPABASE_DB_URL",
    "POSTGRES_URL_NON_POOLING",
  ].map((key) => {
    if (!env[key]) return { key, present: false };
    try {
      const u = new URL(env[key]!);
      const user = decodeURIComponent(u.username);
      return {
        key,
        present: true,
        parseable: true,
        originalDirect:
          u.hostname === `db.${ORIGINAL_SUPABASE_REF}.supabase.co`,
        supabasePooler: /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname),
        originalUser:
          user === "postgres" || user.endsWith(`.${ORIGINAL_SUPABASE_REF}`),
        postgresDatabase: u.pathname === "/postgres",
        standardPort: !u.port || ["5432", "6543"].includes(u.port),
        passwordPresent: Boolean(u.password),
        parameters: [...u.searchParams.keys()].map((k) =>
          /^[a-z_]{1,30}$/.test(k) ? k : "other",
        ),
      };
    } catch {
      return { key, present: true, parseable: false };
    }
  });
}

// The structural pool port also permits deterministic offline tests without any credentials.
export interface OperationsPgClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  release(error?: Error | boolean): void;
}
export interface OperationsPgPool {
  connect(): Promise<OperationsPgClient>;
  end(): Promise<void>;
}

/**
 * No DDL, accounts, seeds, fallback, or public-table writes at connection time.
 * Every query owns a checked-out connection and a transaction-local search path.
 * This works with Supabase transaction pooling; it never depends on session SET.
 */
export function postgresOperationsDatabase(
  pool: OperationsPgPool,
): OperationsDatabase {
  async function transaction<T>(
    work: (tx: OperationsQuery) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    let poisoned = false;
    try {
      await client.query("begin");
      await client.query(`set local search_path to ${SEARCH_PATH}`);
      await client.query("set local statement_timeout = '15s'");
      await client.query("set local lock_timeout = '5s'");
      // Bound locks left idle by stalled external work without changing pool/session defaults.
      await client.query(
        "set local idle_in_transaction_session_timeout = '60s'",
      );
      const tx: OperationsQuery = {
        async query<R>(sql: string, params?: unknown[]) {
          const result = await client.query(sql, params);
          return { rows: result.rows as R[] };
        },
        async exec(sql: string) {
          await client.query(sql);
        },
      };
      const result = await work(tx);
      await client.query("commit");
      return result;
    } catch (error) {
      try {
        await client.query("rollback");
      } catch {
        poisoned = true;
      }
      throw error;
    } finally {
      client.release(poisoned);
    }
  }
  return {
    transaction,
    close: () => pool.end(),
    query: (sql, params) => transaction((tx) => tx.query(sql, params)),
    exec: (sql) => transaction((tx) => tx.exec(sql)),
  };
}

/** Explicit factory, intentionally not activated by operationsDb/HTTP until the legacy bridge passes. */
export async function connectProductionOperationsDatabase(
  env: NodeJS.ProcessEnv = process.env,
) {
  const config = validateOperationsPostgresConfig(env);
  const { Pool } = await import("pg");
  const pool = new Pool({
    ...config,
    ssl: {
      rejectUnauthorized: true,
      ca: [...rootCertificates, ...supabaseProductionCa],
    },
    max: 3,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 10000,
    // Keep bigint values exact: pg's default int8 parser intentionally returns strings.
  });
  // Never log provider errors (they may include SQL/connection information).
  pool.on("error", () => {});
  return {
    database: postgresOperationsDatabase(pool),
    close: () => pool.end(),
  };
}
