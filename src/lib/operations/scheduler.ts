import { operationsContext } from "./production-context";
/** Durable local scheduler. Internal artifacts only; provider delivery remains separately gated. */
import { randomUUID } from "node:crypto";
import { operationsDb, readState, isolatedOperationsEnabled } from "./store";
import { body, reply } from "./http";
import { text, getOrder } from "./service";
import { recognizedRevenue, approvedPaidFor } from "./advanced";
import { buildReport, assertSchedule } from "../v2/advisor/a6-reports";
import { createOutboxEvent } from "../v2/notifications";
import type { Profile } from "../domain";
export async function scheduleSchema() {
  const db = await operationsDb();
  if (operationsContext()) return db;
  await db.exec(`
create table if not exists operation_jobs(id text primary key, order_id text not null, next_at bigint not null, interval_minutes integer not null, timezone text not null, enabled boolean not null default true, by_actor text not null);
create table if not exists operation_runs(id text primary key, job_id text not null, due_at bigint not null, artifact jsonb not null, outbox jsonb not null, created_at timestamptz default now(), unique(job_id,due_at));`);
  return db;
}
export async function runScheduled(now = Date.now()) {
  if (!isolatedOperationsEnabled() && !operationsContext()) return 0;
  const db = await scheduleSchema();
  let done = 0;
  // Bounded work per tick; overdue intervals coalesce into one factual report, never financial side effects.
  for (let i = 0; i < 10; i++) {
    const result = await db.transaction(async (tx) => {
      const due = await tx.query<{
        id: string;
        order_id: string;
        next_at: number;
        interval_minutes: number;
      }>(
        "select id,order_id,next_at,interval_minutes from operation_jobs where enabled=true and next_at<=$1 order by next_at limit 1 for update",
        [now],
      );
      const job = due.rows[0];
      if (!job) return false;
      const state = await tx.query<{ body: import("./store").State }>(
        "select body from workspace where id=1",
      );
      const { order, flow } = getOrder(state.rows[0].body, job.order_id),
        revenue = recognizedRevenue(
          order,
          flow,
          approvedPaidFor(state.rows[0].body, order),
        );
      const artifact = buildReport({
        title: "تقرير مجدول للطلب #AS-" + order.number,
        generatedAt: new Date(now).toISOString(),
        facts: [
          {
            metricId: "delivered",
            label: "إيراد مسلم (أصغر وحدة نقدية)",
            valueMinor: revenue.toString(),
            currency: order.currency,
            source: "Persisted invoice and delivered quantities only",
          },
        ],
      });
      const event = createOutboxEvent({
        id: randomUUID(),
        type: "report.ready",
        dedupeKey: job.id + ":" + job.next_at,
        payload: {
          orderId: order.id,
          delivery: "internal-artifact-only",
          providerDelivery: "not-authorized",
        },
      });
      await tx.query(
        "insert into operation_runs(id,job_id,due_at,artifact,outbox) values($1,$2,$3,$4,$5) on conflict(job_id,due_at) do nothing",
        [
          randomUUID(),
          job.id,
          job.next_at,
          JSON.stringify(artifact),
          JSON.stringify(event),
        ],
      );
      await tx.query("update operation_jobs set next_at=$1 where id=$2", [
        now + job.interval_minutes * 60000,
        job.id,
      ]);
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        ["isolated-scheduler", "report.generated", job.id],
      );
      return true;
    });
    if (!result) break;
    done++;
  }
  return done;
}
export async function schedulerHttp(
  request: Request,
  segments: string[],
  actor: Profile,
) {
  if (actor.role !== "admin") throw Error("FORBIDDEN");
  const db = await scheduleSchema(),
    path = segments.join("/");
  if (request.method === "GET" && path === "") {
    const jobs = await db.query(
        "select * from operation_jobs order by next_at limit 100",
      ),
      runs = await db.query(
        "select * from operation_runs order by created_at desc limit 50",
      );
    return reply({
      jobs: jobs.rows,
      runs: runs.rows,
      providerDelivery: "disabled — internal reports only",
    });
  }
  if (request.method === "POST" && path === "create") {
    const p = await body(request),
      orderId = text(p.orderId),
      state = await readState();
    getOrder(state, orderId);
    const interval = Number(p.intervalMinutes);
    if (!Number.isSafeInteger(interval) || interval < 1 || interval > 525600)
      throw Error("INVALID_INTERVAL");
    const next = Date.parse(text(p.nextAt, 100)),
      timezone = text(p.timezone, 100);
    if (!Number.isFinite(next)) throw Error("INVALID_INSTANT");
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format();
    assertSchedule({ cron: "* * * * *", timezone });
    const id = text(p.id, 100);
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("INVALID_ID");
    await db.transaction(async (tx) => {
      const old = await tx.query<{
        order_id: string;
        interval_minutes: number;
        timezone: string;
      }>("select * from operation_jobs where id=$1", [id]);
      if (
        old.rows[0] &&
        (old.rows[0].order_id !== orderId ||
          old.rows[0].interval_minutes !== interval ||
          old.rows[0].timezone !== timezone)
      )
        throw Error("JOB_REUSED");
      if (!old.rows.length) {
        await tx.query(
          "insert into operation_jobs(id,order_id,next_at,interval_minutes,timezone,by_actor) values($1,$2,$3,$4,$5,$6)",
          [id, orderId, next, interval, timezone, actor.id],
        );
        await tx.query(
          "insert into audit(actor,action,target) values($1,$2,$3)",
          [actor.id, "schedule.create", id],
        );
      }
    });
    return reply({ confirmed: true, id });
  }
  if (request.method === "POST" && path === "toggle") {
    const p = await body(request);
    if (typeof p.enabled !== "boolean") throw Error("INVALID_ENABLED");
    await db.transaction(async (tx) => {
      await tx.query("update operation_jobs set enabled=$1 where id=$2", [
        p.enabled,
        text(p.id),
      ]);
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        [actor.id, "schedule.toggle", text(p.id)],
      );
    });
    return reply({ confirmed: true });
  }
  if (request.method === "POST" && path === "run")
    return reply({ confirmed: true, generated: await runScheduled() });
  return reply({ error: "NOT_FOUND" }, 404);
}
const globalScheduler = globalThis as typeof globalThis & {
  __asoomScheduler?: ReturnType<typeof setInterval>;
  __asoomSchedulerBusy?: boolean;
};
export function startScheduler() {
  if (!isolatedOperationsEnabled() || globalScheduler.__asoomScheduler) return;
  globalScheduler.__asoomScheduler = setInterval(async () => {
    if (globalScheduler.__asoomSchedulerBusy) return;
    globalScheduler.__asoomSchedulerBusy = true;
    try {
      await runScheduled();
    } catch {
      console.error(
        "ASOOM_LOCAL_SCHEDULER_FAILED: jobs retained for retry; no money or providers touched.",
      );
    } finally {
      globalScheduler.__asoomSchedulerBusy = false;
    }
  }, 15000);
  globalScheduler.__asoomScheduler.unref();
}
