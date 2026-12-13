/** Owner-enabled operational notifications. Durable outbox; uncertain delivery never auto-retried. */
import { createHash, randomUUID } from "node:crypto";
import type { Profile } from "../domain";
import type { State } from "./store";
import type { TelegramConnection } from "../telegram-crypto";
import { telegramRequest } from "../telegram-client";
import { operationsContext } from "./production-context";
import { operationsDb, readState } from "./store";
import { body, reply } from "./http";
import { exact, display } from "./service";
export async function notificationSchema() {
  const db = await operationsDb();
  if (!operationsContext())
    await db.exec(`create table if not exists smart_notification_state(id text primary key,body jsonb not null);
    create table if not exists smart_notification_outbox(id text primary key,body jsonb not null,state text not null default 'pending',message_id bigint,created_at timestamptz default now());
    insert into smart_notification_state values('__config','{"enabled":false}') on conflict do nothing;`);
  return db;
}
export function notificationSnapshots(state: State) {
  return state.data.orders.map((o) => {
    const f = state.flows[o.id];
    const facts = {
      status: o.status,
      approved: !!f?.approved,
      net: f?.approved ? display(f.price.netTotal) : "غير معتمدة",
      currency: o.currency,
      payments: state.data.payments
        .filter((p) => p.orderId === o.id)
        .map((p) => ({ id: p.id, amount: exact(o.currency, p.amount).minor }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      proofs: f?.transfers.map((t) => ({ id: t.id, state: t.state })) || [],
      parcels:
        f?.parcels.map((p) => ({
          id: p.id,
          stage: p.stage,
          delivered: p.deliveredQuantity,
          tracking: p.tracking || "",
        })) || [],
      returns: f?.returns.map((r) => ({ id: r.id, state: r.state })) || [],
    };
    return {
      id: o.id,
      number: o.number,
      facts,
      fingerprint: createHash("sha256")
        .update(JSON.stringify(facts))
        .digest("hex"),
    };
  });
}
export async function collectNotifications() {
  const db = await notificationSchema();
  return db.transaction(async (tx) => {
    const config = (
      await tx.query<{ body: { enabled: boolean } }>(
        "select body from smart_notification_state where id='__config' for update",
      )
    ).rows[0];
    if (!config?.body.enabled) return 0;
    const state = (
      await tx.query<{ body: State }>("select body from workspace where id=1")
    ).rows[0].body;
    const snapshots = notificationSnapshots(state);
    let count = 0;
    for (const s of snapshots) {
      const old = (
        await tx.query<{ body: { fingerprint: string } }>(
          "select body from smart_notification_state where id=$1",
          [s.id],
        )
      ).rows[0];
      if (old?.body.fingerprint === s.fingerprint) continue;
      const id = s.id + ":" + randomUUID();
      const message = `ASOOM — تحديث تشغيلي للطلب #AS-${s.number}\nالحالة: ${({ pending: "قيد المتابعة", shipping: "قيد الشحن", completed: "مكتمل", cancelled: "ملغى" } as Record<string, string>)[s.facts.status] || s.facts.status}\nالفاتورة: ${s.facts.net} ${s.facts.currency}\nدفعات مؤكدة مسجلة: ${s.facts.payments.length}\nإثباتات بانتظار المراجعة: ${s.facts.proofs.filter((p) => p.state === "submitted").length}\nطرود مسجلة: ${s.facts.parcels.length} · مسلمة: ${s.facts.parcels.filter((p) => p.stage === "delivered").length}\nراجعي الطلب داخل النظام. هذا تنبيه للإدارة وليس تأكيد شراء أو دفع للعميلة.`;
      await tx.query(
        "insert into smart_notification_outbox(id,body) values($1,$2) on conflict do nothing",
        [id, JSON.stringify({ orderId: s.id, message })],
      );
      await tx.query(
        "insert into smart_notification_state(id,body) values($1,$2) on conflict(id) do update set body=excluded.body",
        [s.id, JSON.stringify({ fingerprint: s.fingerprint })],
      );
      count++;
    }
    return count;
  });
}
export async function sendPendingNotifications(
  connection: TelegramConnection,
  transport: typeof fetch = fetch,
) {
  const db = await notificationSchema();
  let sent = 0;
  for (let i = 0; i < 1; i++) {
    const job = await db.transaction(async (tx) => {
      const enabled = (
        await tx.query<{ body: { enabled: boolean } }>(
          "select body from smart_notification_state where id='__config' for update",
        )
      ).rows[0]?.body.enabled;
      if (!enabled) return undefined;
      const item = (
        await tx.query<{ id: string; body: { message: string } }>(
          "select id,body from smart_notification_outbox where state='pending' order by created_at,id limit 1 for update",
        )
      ).rows[0];
      if (item)
        await tx.query(
          "update smart_notification_outbox set state='sending' where id=$1",
          [item.id],
        );
      return item;
    });
    if (!job) break;
    try {
      const form = new FormData();
      form.append("chat_id", connection.chatId);
      form.append("text", job.body.message);
      form.append("disable_notification", "true");
      const result = (await telegramRequest(
        connection,
        "sendMessage",
        form,
        transport,
      )) as { message_id?: number };
      if (!Number.isSafeInteger(result?.message_id) || result.message_id! <= 0)
        throw Error("UNCONFIRMED_DELIVERY");
      await db.query(
        "update smart_notification_outbox set state='sent',message_id=$1 where id=$2",
        [result.message_id, job.id],
      );
      sent++;
    } catch {
      await db.query(
        "update smart_notification_outbox set state='uncertain' where id=$1",
        [job.id],
      );
    }
  }
  return sent;
}
export async function tickNotifications() {
  const queued = await collectNotifications();
  if (!operationsContext())
    return { queued, sent: 0, delivery: "isolated-no-provider" };
  const db = await notificationSchema();
  if (
    !(
      await db.query<{ body: { enabled: boolean } }>(
        "select body from smart_notification_state where id='__config'",
      )
    ).rows[0]?.body.enabled
  )
    return { queued, sent: 0, delivery: "disabled" };
  const { connection } = await (
    await import("../telegram-settings")
  ).readTelegramSettings();
  if (!connection)
    return { queued, sent: 0, delivery: "original-telegram-not-configured" };
  return {
    queued,
    sent: await sendPendingNotifications(connection),
    delivery: "confirmed-messages-only",
  };
}
export async function notificationsHttp(
  request: Request,
  path: string,
  actor: Profile,
) {
  if (!actor.active || actor.role !== "admin") throw Error("FORBIDDEN");
  const db = await notificationSchema();
  if (path === "settings" && request.method === "GET")
    return reply({
      config: (
        await db.query(
          "select body from smart_notification_state where id='__config'",
        )
      ).rows[0],
      events: (
        await db.query(
          "select id,state,message_id,created_at from smart_notification_outbox order by created_at desc limit 30",
        )
      ).rows,
    });
  if (path === "settings" && request.method === "POST") {
    const p = await body(request);
    if (typeof p.enabled !== "boolean") throw Error("INVALID_SETTINGS");
    const snapshots = notificationSnapshots(await readState());
    await db.transaction(async (tx) => {
      await tx.query(
        "select body from smart_notification_state where id='__config' for update",
      );
      if (!p.enabled)
        await tx.query(
          "update smart_notification_outbox set state='cancelled' where state='pending'",
        );
      // Enable starts from a fresh baseline: no flood of historical messages, no replay of disabled events.
      for (const s of snapshots)
        await tx.query(
          "insert into smart_notification_state(id,body) values($1,$2) on conflict(id) do update set body=excluded.body",
          [s.id, JSON.stringify({ fingerprint: s.fingerprint })],
        );
      await tx.query(
        "update smart_notification_state set body=$1 where id='__config'",
        [
          JSON.stringify({
            enabled: p.enabled,
            by: actor.id,
            at: new Date().toISOString(),
          }),
        ],
      );
      await tx.query(
        "insert into audit(actor,action,target) values($1,'notifications.settings',$2)",
        [actor.id, String(p.enabled)],
      );
    });
    return reply({ confirmed: true });
  }
  if (path === "tick" && request.method === "POST")
    return reply(await tickNotifications());
  throw Error("NOT_FOUND");
}
