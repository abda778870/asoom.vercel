import { randomBytes } from "node:crypto";
import { body, reply, sameOrigin, cookieAttributes } from "./http";
import { operationsDb, hash, readState, transact, type State } from "./store";
import { getOrder, display, submitCustomerProof, text } from "./service";
import { money } from "../v2/exact-money";
import type { Profile } from "../domain";
const COOKIE = "asoom_local_customer";
export async function customerHttp(request: Request, segments: string[]) {
  const path = segments.join("/");
  if (request.method !== "GET") sameOrigin(request);
  const db = await operationsDb();
  if (path === "exchange" && request.method === "POST") {
    const input = await body(request);
    const token = text(input.token, 100);
    const session = randomBytes(32).toString("hex"),
      csrf = randomBytes(32).toString("hex");
    await db.transaction(async (tx) => {
      const row = await tx.query<{ body: State }>(
        "select body from workspace where id=1 for update",
      );
      const state = row.rows[0].body;
      const link = state.customerLinks?.find(
        (l) => l.tokenHash === hash(token),
      );
      if (!link || link.used || link.expiresAt <= Date.now())
        throw new Error("UNAUTHORIZED");
      getOrder(state, link.orderId);
      link.used = true;
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(state),
      ]);
      await tx.query(
        "insert into customer_sessions(token_hash,csrf,order_id,expires_at) values($1,$2,$3,$4)",
        [hash(session), csrf, link.orderId, Date.now() + 28800000],
      );
    });
    const secure = cookieAttributes(request);
    return reply({ csrf }, 200, {
      "Set-Cookie": `${COOKIE}=${session}; HttpOnly; Path=/api/operations/customer; Max-Age=28800${secure}`,
    });
  }
  const token = (request.headers.get("cookie") || "")
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
  if (!token) throw new Error("UNAUTHORIZED");
  const sessions = await db.query<{ csrf: string; order_id: string }>(
    "select csrf,order_id from customer_sessions where token_hash=$1 and expires_at>$2",
    [hash(token), Date.now()],
  );
  const session = sessions.rows[0];
  if (!session) throw new Error("UNAUTHORIZED");
  if (
    request.method !== "GET" &&
    request.headers.get("x-asoom-csrf") !== session.csrf
  )
    throw new Error("CSRF_DENIED");
  const state = await readState();
  const { order, flow } = getOrder(state, session.order_id);
  const customer = state.data.customers.find((c) => c.id === order.customerId);
  if (path === "request" && request.method === "GET")
    return reply({
      csrf: session.csrf,
      number: order.number,
      status: order.status,
      customerName: flow.document?.customer.name || customer?.name || "العميل",
      product: order.product,
      quantity: order.quantity,
      total: display(flow.price.netTotal),
      invoiceApproved: flow.approved,
      lines: flow.price.lines.map((l) => ({
        name: flow.lines.find((x) => x.lineId === l.lineId)!.name,
        quantity: l.quantity,
        total: display(l.net),
      })),
      payments: state.data.payments
        .filter((p) => p.orderId === order.id)
        .map((p) => ({
          amount: p.amount,
          currency: order.currency,
          at: p.createdAt,
        })),
      transfers: flow.transfers.map((t) => ({
        reference: t.reference,
        state: t.state,
        amount: display(t.amount),
      })),
      parcels: flow.parcels.map((p) => ({
        quantity: p.quantity,
        delivered: p.deliveredQuantity,
        stage: p.stage,
      })),
      returns: flow.returns.map((r) => ({
        quantity: r.quantity,
        state: r.state,
        amount: display(money(order.currency, BigInt(r.amountMinor))),
      })),
    });
  if (path === "proof" && request.method === "POST") {
    const input = await body(request);
    const actor: Profile = {
      id: `customer:${order.customerId}`,
      name: customer?.name || "عميل",
      username: "customer-portal",
      role: "staff",
      active: true,
      permissions: { add: false, payment: false, profit: false, delete: false },
    };
    const result = await transact(
      actor,
      text(input.operationId, 100),
      input,
      "customer.transfer.submit",
      order.id,
      (current) => submitCustomerProof(current, order.id, actor, input),
    );
    return reply(result);
  }
  if (path === "logout" && request.method === "POST") {
    await db.query("delete from customer_sessions where token_hash=$1", [
      hash(token),
    ]);
    return reply({ ok: true }, 200, {
      "Set-Cookie": `${COOKIE}=; HttpOnly; Path=/api/operations/customer; Max-Age=0${cookieAttributes(request)}`,
    });
  }
  return reply({ error: "NOT_FOUND" }, 404);
}
