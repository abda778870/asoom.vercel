import { AsyncLocalStorage } from "node:async_hooks";
import type { OperationsDatabase } from "./database";
import type { Profile } from "../domain";
import {
  ORIGINAL_SUPABASE_REF,
  connectProductionOperationsDatabase,
} from "./postgres";
import { originalTablesDatabase } from "./original-database";

export function productionOperationsEnabled() {
  return (
    process.env.ASOOM_OPERATIONS_PRODUCTION === "1" &&
    process.env.VERCEL_ENV === "production" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ===
      `https://${ORIGINAL_SUPABASE_REF}.supabase.co`
  );
}
type Context = { database: OperationsDatabase; actor?: Profile };
const contexts = new AsyncLocalStorage<Context>();
let connection:
  ReturnType<typeof connectProductionOperationsDatabase> | undefined;
export const operationsContext = () => contexts.getStore();
/** One request-scoped actor, never a global mutable auth identity or preview fallback. */
export async function withProductionOperations<T>(
  actor: Profile | undefined,
  work: () => Promise<T>,
) {
  if (!productionOperationsEnabled()) throw Error("OPERATIONS_NOT_ENABLED");
  connection ??= connectProductionOperationsDatabase().catch((e) => {
    connection = undefined;
    throw e;
  });
  const { database } = await connection;
  return contexts.run(
    {
      actor,
      database: originalTablesDatabase(
        database,
        () => contexts.getStore()?.actor,
      ),
    },
    work,
  );
}
/** Extension grants authenticate their original creator after token validation. */
export function withOperationsActor<T>(actor: Profile, work: () => Promise<T>) {
  const context = contexts.getStore();
  return context ? contexts.run({ ...context, actor }, work) : work();
}
