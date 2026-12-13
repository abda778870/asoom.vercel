import { projectOriginalReceipts } from "./receipt-projection";
import type { Profile } from "../domain";
import type { OperationsDatabase, OperationsQuery } from "./database";
import type { State } from "./store";
import {
  applyEngineInvoiceView,
  projectInvoiceChanges,
} from "./invoice-projection";
import {
  canonicalOriginalJson,
  hydrateOriginalState,
  originalOrderFingerprint,
  originalCommercialFingerprint,
  readOriginalAppData,
  writeOriginalAppDeltas,
} from "./original-data";

/**
 * Transactional canonical-table adapter. Still requires an explicitly provisioned sidecar schema;
 * never creates schema, seeds accounts, or bootstraps from preview data at request time.
 */
export function originalTablesDatabase(
  base: OperationsDatabase,
  actor: () => Profile | undefined,
): OperationsDatabase {
  async function transaction<T>(
    work: (tx: OperationsQuery) => Promise<T>,
  ): Promise<T> {
    return base.transaction(async (raw) => {
      // Acquire the original lifecycle lock only when accessing canonical workspace data.
      // Private upload chunking / Telegram network waits must never block all original payments.
      let lifecycleLocked = false;
      let original: Awaited<ReturnType<typeof readOriginalAppData>> | undefined;
      let hydrated: State | undefined;
      let storedBefore: State | undefined;
      const me = actor();
      const tx: OperationsQuery = {
        exec: (sql) => raw.exec(sql),
        async query<R>(sql: string, params?: unknown[]) {
          if (
            /^select body from workspace where id=1(?: for update)?$/.test(sql)
          ) {
            if (!lifecycleLocked) {
              await raw.query("select pg_advisory_xact_lock(731904822)");
              lifecycleLocked = true;
            }
            const result = await raw.query<{ body: State }>(sql, params);
            if (!result.rows[0])
              throw Error("ORIGINAL_WORKSPACE_NOT_PROVISIONED");
            storedBefore = structuredClone(result.rows[0].body);
            original = await readOriginalAppData(raw);
            if (me) {
              const current = original.profiles.find(
                (p) => p.id === me.id && p.active,
              );
              if (
                !current ||
                canonicalOriginalJson(current) !== canonicalOriginalJson(me)
              )
                throw Error("ORIGINAL_PROFILE_REFRESH_REQUIRED");
            }
            hydrated = applyEngineInvoiceView(
              hydrateOriginalState(result.rows[0].body, original),
            );
            return { rows: [{ body: structuredClone(hydrated) }] as R[] };
          }
          if (sql === "update workspace set body=$1 where id=1") {
            if (!original || !hydrated || typeof params?.[0] !== "string")
              throw Error("CANONICAL_STATE_MUST_BE_READ_FIRST");
            const next = JSON.parse(params[0]) as State;
            // Explicitly non-financial metadata can be updated even when an unrelated legacy
            // order needs reconciliation. Never write hydrated original records back in this path.
            const financialShape = (s: State) => {
              const copy = { ...s };
              delete copy.intelligence;
              delete copy.purchaseJourneys;
              copy.revision = 0;
              return canonicalOriginalJson(copy);
            };
            if (
              storedBefore &&
              (canonicalOriginalJson(hydrated.intelligence ?? null) !==
                canonicalOriginalJson(next.intelligence ?? null) ||
                canonicalOriginalJson(hydrated.purchaseJourneys ?? null) !==
                  canonicalOriginalJson(next.purchaseJourneys ?? null)) &&
              financialShape(hydrated) === financialShape(next)
            ) {
              const persisted = {
                ...storedBefore,
                intelligence: next.intelligence,
                purchaseJourneys: next.purchaseJourneys,
                revision: next.revision,
              };
              return raw.query<R>(sql, [JSON.stringify(persisted)]);
            }
            if (hydrated.originalConflicts?.length)
              throw Error("ORIGINAL_ORDER_CHANGED_REVIEW_REQUIRED");
            projectOriginalReceipts(original, hydrated, next, me);
            const relational = await projectInvoiceChanges(
              raw,
              original,
              hydrated,
              next,
              me,
            );
            await writeOriginalAppDeltas(raw, original, relational, me);
            // INSERT assigns the original identity sequence, not the engine draft number.
            for (const order of next.data.orders) {
              const row = relational.orders.find((o) => o.id === order.id);
              if (row) order.number = row.number;
            }
            next.originalSources = Object.fromEntries(
              relational.orders.map((order) => [
                order.id,
                originalOrderFingerprint(order),
              ]),
            );
            next.originalCommercialSources = Object.fromEntries(
              relational.orders.map((order) => [
                order.id,
                originalCommercialFingerprint(order),
              ]),
            );
            next.originalConflicts = [];
            // Persist only engines' metadata. Original relational records are hydrated every time,
            // never copied back over public tables from an old workspace snapshot.
            const persisted = {
              ...next,
              data: {
                orders: [],
                customers: [],
                departments: [],
                payments: [],
                expenses: [],
                activities: [],
                profiles: [],
              },
            };
            await raw.query(sql, [JSON.stringify(persisted)]);
            return { rows: [] as R[] };
          }
          return raw.query<R>(sql, params);
        },
      };
      return work(tx);
    });
  }
  return {
    transaction,
    query: (sql, params) => transaction((tx) => tx.query(sql, params)),
    exec: (sql) => transaction((tx) => tx.exec(sql)),
    close: () => base.close(),
  };
}
