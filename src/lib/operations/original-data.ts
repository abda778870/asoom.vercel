/** Canonical legacy-table bridge. No credentials, client constructors or production activation. */
import { createHash } from "node:crypto";
import {
  emptyData,
  canManageWork,
  type AppData,
  type Order,
  type Profile,
} from "../domain";
import type { OperationsQuery } from "./database";
import type { State } from "./store";
import { newFlow } from "./service";

type Row = Record<string, unknown>;
export function canonicalOriginalJson(value: unknown): string {
  if (Array.isArray(value))
    return "[" + value.map(canonicalOriginalJson).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonicalOriginalJson(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value) ?? "null";
}
const same = (a: unknown, b: unknown) =>
  canonicalOriginalJson(a) === canonicalOriginalJson(b);
const string = (x: unknown) => (x == null ? "" : String(x));
const timestamp = (x: unknown) =>
  new Date(x instanceof Date ? x : string(x)).toISOString();
export function originalOrderFingerprint(order: Order) {
  return createHash("sha256")
    .update(canonicalOriginalJson(order))
    .digest("hex");
}
export function originalCommercialFingerprint(order: Order) {
  const {
    id,
    customerId,
    departmentId,
    product,
    details,
    quantity,
    total,
    currency,
    items,
    pricingMode,
  } = order;
  return createHash("sha256")
    .update(
      canonicalOriginalJson({
        id,
        customerId,
        departmentId,
        product,
        details,
        quantity,
        total,
        currency,
        items,
        pricingMode,
      }),
    )
    .digest("hex");
}
export async function readOriginalAppData(
  tx: OperationsQuery,
): Promise<AppData> {
  const read = async (table: string, filter = "deleted_at is null") =>
    (
      await tx.query<{ body: Row }>(
        `select to_jsonb(t) body from public.${table} t ${filter ? "where " + filter : ""} order by id`,
      )
    ).rows.map((r) => r.body);
  const profiles = await read("profiles");
  const customers = await read("customers");
  const customerIds = new Set(customers.map((r) => r.id));
  const orders = (await read("orders")).filter((r) =>
    customerIds.has(r.customer_id),
  );
  const orderIds = new Set(orders.map((r) => r.id));
  return {
    ...structuredClone(emptyData),
    itemImagesReady: true,
    profiles: profiles.map((r) => ({
      id: string(r.id),
      name: string(r.name),
      username: string(r.username),
      role: r.role as Profile["role"],
      permissions: r.permissions as Profile["permissions"],
      active: r.active === true,
    })),
    customers: customers.map((r) => ({
      id: string(r.id),
      name: string(r.name),
      phone: string(r.phone),
      city: string(r.city),
      tag: r.tag as AppData["customers"][number]["tag"],
    })),
    departments: (await read("departments", "")).map((r) => ({
      id: string(r.id),
      name: string(r.name),
      kind: r.kind as AppData["departments"][number]["kind"],
    })),
    orders: orders.map((r) => ({
      id: string(r.id),
      number: Number(r.number),
      customerId: string(r.customer_id),
      departmentId: string(r.department_id),
      product: string(r.product),
      details: string(r.details),
      batch: string(r.batch),
      quantity: Number(r.quantity),
      total: Number(r.total),
      cost: r.cost == null ? null : Number(r.cost),
      currency: r.currency as Order["currency"],
      status: r.status as Order["status"],
      paymentMethod: r.payment_method as Order["paymentMethod"],
      ...(r.image ? { image: string(r.image) } : {}),
      createdAt: timestamp(r.created_at),
      createdBy: string(r.created_by),
      items: r.items as Order["items"],
      pricingMode: r.pricing_mode as Order["pricingMode"],
    })),
    payments: (await read("payments"))
      .filter((r) => orderIds.has(r.order_id))
      .map((r) => ({
        id: string(r.id),
        orderId: string(r.order_id),
        amount: Number(r.amount),
        ...(r.receipt ? { receipt: string(r.receipt) } : {}),
        createdAt: timestamp(r.created_at),
        createdBy: string(r.created_by),
      })),
    expenses: (await read("expenses")).map((r) => ({
      id: string(r.id),
      title: string(r.title),
      amount: Number(r.amount),
      currency: r.currency as AppData["expenses"][number]["currency"],
      createdAt: timestamp(r.created_at),
      createdBy: string(r.created_by),
    })),
    activities: (await read("activities")).map((r) => ({
      id: string(r.id),
      text: string(r.text),
      user: string(
        r.original_actor_name || profiles.find((p) => p.id === r.actor)?.name,
      ),
      kind: r.kind as AppData["activities"][number]["kind"],
      createdAt: timestamp(r.created_at),
      protected: r.is_recycle_audit === true,
    })),
  };
}

/** Stable IDs across read-only requests; no fake invoice approval or fabricated delivery history. */
export function hydrateOriginalState(metadata: State, data: AppData): State {
  const state = structuredClone(metadata);
  state.data = structuredClone(data);
  state.originalSources ??= {};
  state.originalCommercialSources ??= {};
  state.originalConflicts = [];
  for (const order of state.data.orders) {
    const fingerprint = originalOrderFingerprint(order);
    const saved = state.flows[order.id];
    if (
      saved &&
      state.originalSources[order.id] !== fingerprint &&
      state.originalCommercialSources[order.id] !==
        originalCommercialFingerprint(order)
    )
      state.originalConflicts.push(order.id);
    if (!saved) {
      let index = 0;
      const ids = () => {
        const hex = createHash("sha256")
          .update(`asoom-original-flow-v1:${order.id}:${index++}`)
          .digest("hex");
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      };
      const flow = newFlow(order, ids);
      flow.group.createdAt = order.createdAt;
      state.flows[order.id] = flow;
      state.originalSources[order.id] = fingerprint;
      state.originalCommercialSources[order.id] =
        originalCommercialFingerprint(order);
    }
  }
  // Legacy writes alter the revision even when no sidecar transaction has occurred.
  const revisionInput = canonicalOriginalJson([metadata.revision, data]);
  state.revision = parseInt(
    createHash("sha256").update(revisionInput).digest("hex").slice(0, 12),
    16,
  );
  return state;
}

function assertNoRemoval(before: { id: string }[], after: { id: string }[]) {
  const ids = new Set(after.map((r) => r.id));
  if (ids.size !== after.length || before.some((r) => !ids.has(r.id)))
    throw Error("ORIGINAL_ROWS_MUST_NOT_BE_REMOVED");
}
function requireActor(actor: Profile | undefined, kind: "add" | "payment") {
  if (!actor?.active || !(canManageWork(actor) || actor.permissions[kind]))
    throw Error("FORBIDDEN");
  return actor;
}

/**
 * Deliberately conservative bridge for the EXISTING original schema.
 * Applies only row-level INSERT/UPDATE deltas; never replaces a table or deletes/truncates rows.
 * Discounts/zero-value legacy projections require a separately reviewed compatible schema change;
 * failing that gate MUST roll back the entire transaction, including engine metadata/audit/dedupe.
 */
export async function writeOriginalAppDeltas(
  tx: OperationsQuery,
  before: AppData,
  after: AppData,
  actor?: Profile,
) {
  for (const key of ["profiles", "departments", "expenses"] as const)
    if (!same(before[key], after[key]))
      throw Error("ORIGINAL_PROTECTED_COLLECTION_CHANGED");
  for (const key of ["customers", "orders", "payments", "activities"] as const)
    assertNoRemoval(before[key], after[key]);
  for (const customer of after.customers) {
    const old = before.customers.find((r) => r.id === customer.id);
    if (same(old, customer)) continue;
    requireActor(actor, "add");
    if (old) {
      await tx.query(
        "update public.customers set name=$2,phone=$3,city=$4,tag=$5 where id=$1 and deleted_at is null returning id",
        [
          customer.id,
          customer.name,
          customer.phone,
          customer.city,
          customer.tag,
        ],
      );
    } else {
      await tx.query(
        "insert into public.customers(id,name,phone,city,tag) values($1,$2,$3,$4,$5)",
        [
          customer.id,
          customer.name,
          customer.phone,
          customer.city,
          customer.tag,
        ],
      );
    }
  }
  for (const order of after.orders) {
    const old = before.orders.find((r) => r.id === order.id);
    if (same(old, order)) continue;
    const me = requireActor(actor, "add");
    if (
      old &&
      (old.currency !== order.currency ||
        old.createdBy !== order.createdBy ||
        old.createdAt !== order.createdAt ||
        old.number !== order.number)
    )
      throw Error("ORIGINAL_ORDER_IDENTITY_IMMUTABLE");
    if (old && old.total !== order.total)
      throw Error(
        "ORIGINAL_FINANCIAL_PROJECTION_REQUIRES_COMPATIBLE_MIGRATION",
      );
    if (!old && order.total <= 0)
      throw Error(
        "ORIGINAL_FINANCIAL_PROJECTION_REQUIRES_COMPATIBLE_MIGRATION",
      );
    if (
      ((!old && order.cost !== null) || (old && old.cost !== order.cost)) &&
      !canManageWork(me)
    )
      throw Error("FORBIDDEN_COST");
    const values = [
      order.id,
      order.customerId,
      order.departmentId,
      order.product,
      order.details,
      order.batch,
      order.quantity,
      order.total,
      order.cost,
      order.currency,
      order.status,
      order.paymentMethod,
      order.image || null,
      order.items == null ? null : JSON.stringify(order.items),
      order.pricingMode || "manual",
    ];
    if (old) {
      await tx.query(
        "update public.orders set customer_id=$2,department_id=$3,product=$4,details=$5,batch=$6,quantity=$7,total=$8,cost=$9,currency=$10,status=$11,payment_method=$12,image=$13,items=$14::jsonb,pricing_mode=$15 where id=$1 and deleted_at is null returning id",
        values,
      );
    } else {
      const rows = await tx.query<{ number: string | number }>(
        "insert into public.orders(id,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,items,pricing_mode,created_by,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17) returning number",
        [...values, me.id, order.createdAt],
      );
      order.number = Number(rows.rows[0].number);
    }
  }
  for (const payment of after.payments) {
    const old = before.payments.find((r) => r.id === payment.id);
    if (old) {
      if (!same(old, payment)) throw Error("ORIGINAL_PAYMENT_IMMUTABLE");
      continue;
    }
    const me = requireActor(actor, "payment");
    await tx.query(
      "insert into public.payments(id,order_id,amount,receipt,created_by) values($1,$2,$3,$4,$5)",
      [
        payment.id,
        payment.orderId,
        payment.amount,
        payment.receipt || null,
        me.id,
      ],
    );
  }
  for (const event of after.activities) {
    const old = before.activities.find((r) => r.id === event.id);
    if (old) {
      if (!same(old, event)) throw Error("ORIGINAL_ACTIVITY_IMMUTABLE");
      continue;
    }
    if (!actor?.active) throw Error("FORBIDDEN");
    await tx.query(
      "insert into public.activities(id,text,actor,kind) values($1,$2,$3,$4)",
      [event.id, event.text, actor.id, event.kind],
    );
  }
}
