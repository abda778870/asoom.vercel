import {
  operationsContext,
  productionOperationsEnabled,
} from "./production-context";
import type { Order, Customer } from "../domain";
import type { OperationsDatabase } from "./database";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { emptyData, type AppData, type Profile } from "../domain";
import type { InvoicePrice, LineInput } from "../v2/invoice-pricing";
import type { Parcel } from "../v2/delivery";
import type { PurchaseGroup, Reservation } from "../v2/purchase-groups";
import type { TransferRecord } from "../v2/transfer-ledger";
import type { InternalList } from "../v2/purchase-assistant";
import type { PairingGrant } from "../v2/extension-contract";

export type Flow = {
  purchaseProgress?: import("../v2/purchase-assistant").ProgressSnapshot;
  proofImages?: Record<
    string,
    { path: string; originalPath: string; sha256: string; at: string }
  >;
  transferProofs?: Record<string, string>;
  fulfilledFees?: Record<string, { at: string; by: string; reference: string }>;
  pricingPolicy?: {
    lineDiscounts: Record<string, import("../v2/invoice-pricing").LineDiscount>;
    invoiceDiscount: import("../v2/invoice-pricing").InvoiceDiscount;
    feeClasses: Record<string, import("../v2/financial-policy").FeeClass>;
  };
  sharedCarts?: Record<string, string>;
  products?: Record<
    string,
    Partial<import("../intake/product").ProductAttributes> & { url?: string }
  >;
  document?: { order: Order; customer: Customer };
  lines: (LineInput & { name: string })[];
  price: InvoicePrice;
  approved: boolean;
  approvedBy?: string;
  approvedAt?: string;
  approvalReason?: string;
  reservations: (Reservation & { lineId: string; supplierRef?: string })[];
  group: PurchaseGroup;
  parcels: (Parcel & {
    lineId: string;
    reservationId: string;
    carrier?: string;
    tracking?: string;
    trackingUpdatedAt?: string;
    trackingBy?: string;
  })[];
  returns: {
    id: string;
    lineId: string;
    quantity: number;
    amountMinor: string;
    reason: string;
    state: "pending" | "approved" | "settled";
    reference?: string;
  }[];
  transfers: TransferRecord[];
  list: InternalList;
  excessMinor: string;
};
export type State = {
  basketActions?: Record<
    string,
    {
      version: number;
      status: "ready" | "held" | "added";
      actor: string;
      at: string;
      signature: string;
    }
  >;
  purchaseJourneys?: Record<
    string,
    import("./purchase-journey").PurchaseJourney
  >;
  intelligence?: import("./product-intelligence").IntelligenceSettings;
  supplierBatches?: import("./supplier-batch").SupplierBatch[];
  receiptApplications?: {
    id: string;
    orderId: string;
    currency: string;
    receivedMinor: string;
    appliedMinor: string;
    excessMinor: string;
    actorId: string;
    at: string;
  }[];
  /** Original-table fingerprints, not a second authoritative copy of business records. */
  originalSources?: Record<string, string>;
  originalCommercialSources?: Record<string, string>;
  originalConflicts?: string[];
  advanced?: import("./advanced").AdvancedData;
  revision: number;
  data: AppData;
  flows: Record<string, Flow>;
  customerLinks?: {
    tokenHash: string;
    orderId: string;
    expiresAt: number;
    used: boolean;
  }[];
  grants: (PairingGrant & {
    tokenHash: string;
    orderId: string;
    used: boolean;
    actorId: string;
    chromeOrigin?: string;
  })[];
};
export function isolatedOperationsEnabled() {
  return (
    process.env.ASOOM_INTEGRATION_PREVIEW === "1" &&
    !process.env.VERCEL &&
    process.env.VERCEL_ENV !== "production"
  );
}
export function assertIsolatedOperations() {
  if (!isolatedOperationsEnabled()) throw new Error("OPERATIONS_NOT_ENABLED");
}
const root = globalThis as typeof globalThis & {
  __asoomOperationsDb?: Promise<OperationsDatabase>;
};
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function operationsDb() {
  const context = operationsContext();
  if (context) return context.database;
  if (productionOperationsEnabled())
    throw Error("OPERATIONS_REQUEST_CONTEXT_REQUIRED");
  assertIsolatedOperations();
  if (!root.__asoomOperationsDb)
    root.__asoomOperationsDb = (async () => {
      const path = resolve(
        process.env.ASOOM_OPERATIONS_LOCAL_PATH ||
          "backups/operations-preview/database",
      );
      await mkdir(path, { recursive: true });
      const { PGlite } = await import("@electric-sql/pglite");
      const db = new PGlite(path);
      await db.exec(`create table if not exists workspace(id int primary key, body jsonb not null);
      create table if not exists commands(key text primary key, actor text not null, fingerprint text not null, result jsonb not null);
      create table if not exists audit(seq bigserial primary key, actor text not null, action text not null, target text not null, at timestamptz not null default now());
      create table if not exists private_media(path text primary key, actor text not null, bytes bytea not null);
      create table if not exists sessions(token_hash text primary key, csrf text not null, profile_id text not null, expires_at bigint not null);
      create table if not exists customer_sessions(token_hash text primary key, csrf text not null, order_id text not null, expires_at bigint not null);
      create table if not exists login_attempts(key text primary key, attempts integer not null, reset_at bigint not null);
      create or replace function audit_locked() returns trigger language plpgsql as $$begin raise exception 'immutable audit'; end$$;
      drop trigger if exists audit_locked on audit;
      create trigger audit_locked before update or delete on audit for each row execute function audit_locked();`);
      const data: AppData = structuredClone(emptyData);
      data.itemImagesReady = true;
      data.profiles = [
        {
          id: "00000000-0000-4000-8000-000000000001",
          name: "إدارة المعاينة المعزولة",
          username: "preview",
          role: "admin",
          active: true,
          permissions: { add: true, payment: true, delete: true, profit: true },
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          name: "قراءة فقط — معاينة",
          username: "viewer",
          role: "staff",
          active: true,
          permissions: {
            add: false,
            payment: false,
            delete: false,
            profit: false,
          },
        },
      ];
      data.departments = [
        { id: randomUUID(), name: "الأزياء", kind: "fashion" },
        { id: randomUUID(), name: "الهواتف", kind: "phone" },
      ];
      data.customers = [
        {
          id: randomUUID(),
          name: "عميلة تجريبية — ليست بيانات حقيقية",
          phone: "967700000000",
          city: "عدن",
          tag: "trusted",
        },
      ];
      await db.query(
        "insert into workspace(id,body) values(1,$1) on conflict do nothing",
        [
          JSON.stringify({
            revision: 1,
            data,
            flows: {},
            grants: [],
          } satisfies State),
        ],
      );
      return db;
    })().catch((error) => {
      root.__asoomOperationsDb = undefined;
      throw error;
    });
  return root.__asoomOperationsDb;
}
export async function readState(): Promise<State> {
  const db = await operationsDb();
  const result = await db.query<{ body: State }>(
    "select body from workspace where id=1",
  );
  return result.rows[0].body;
}
export async function transact<T>(
  actor: Profile,
  key: string,
  command: unknown,
  action: string,
  target: string,
  change: (state: State) => T,
): Promise<T> {
  if (!actor.active || !/^[\w-]{8,100}$/.test(key))
    throw new Error("INVALID_OPERATION");
  const db = await operationsDb();
  return db.transaction(async (tx) => {
    // Lock before reading the dedupe key: unlike embedded single-session execution,
    // concurrent PostgreSQL connections can otherwise both observe a missing key.
    const row = await tx.query<{ body: State }>(
      "select body from workspace where id=1 for update",
    );
    if (!row.rows[0]) throw new Error("WORKSPACE_NOT_INITIALIZED");
    const fingerprint = hash(JSON.stringify(command));
    const previous = await tx.query<{
      actor: string;
      fingerprint: string;
      result: T;
    }>("select actor,fingerprint,result from commands where key=$1", [key]);
    if (previous.rows[0]) {
      const p = previous.rows[0];
      if (p.actor !== actor.id || p.fingerprint !== fingerprint)
        throw new Error("OPERATION_REUSED");
      return p.result;
    }
    const state = row.rows[0].body;
    const result = change(state);
    state.revision++;
    await tx.query("update workspace set body=$1 where id=1", [
      JSON.stringify(state),
    ]);
    await tx.query(
      "insert into commands(key,actor,fingerprint,result) values($1,$2,$3,$4)",
      [key, actor.id, fingerprint, JSON.stringify(result)],
    );
    await tx.query("insert into audit(actor,action,target) values($1,$2,$3)", [
      actor.id,
      action,
      target,
    ]);
    return result;
  });
}
