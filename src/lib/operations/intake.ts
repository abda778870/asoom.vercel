import { sharedCart, cartKey, cartLineKey } from "../intake/shared-cart";
import { supplierCard, customerQuote } from "./customer-product";
import { supplierAnalysisBudget } from "../server/work-budget";
import { canonicalProduct } from "./product-intelligence";
import type { PricingPolicy } from "../intake/smart-pricing";
import {
  safeProductAttributes,
  productDescription,
  type ProductAttributes,
} from "../intake/product";
import { operationsContext } from "./production-context";
import {
  archiveIntakeUpload,
  archiveScopedIntakeUpload,
} from "./intake-archive";
/** Customer-only intake: paged rows and resumable byte chunks, never the staff workspace. */
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { decodeRasterPreview } from "../server/raster-image";
import { readBoundedResponse } from "../server/bounded-response";
import { perceptualImageHash } from "../intake/image-fingerprint";
import { operationsDb, readState, hash, type State } from "./store";
import { body, reply, sameOrigin, cookieAttributes } from "./http";
import { text, exact, legacyCommand } from "./service";
import { moneyToDecimal, units } from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";
import type { Profile } from "../domain";
import { buildWhatsAppShare } from "../v2/notifications";
import { intakeWhatsAppPhone } from "../intake/whatsapp-phone";
const COOKIE = "asoom_intake";
const CHUNK = 512 * 1024,
  FILE_LIMIT = 20 * 1024 * 1024;
export async function intakeSchema() {
  const db = await operationsDb();
  if (operationsContext()) return db;
  await db.exec(`
create table if not exists intake_requests(id text primary key, customer_id text not null, state text not null default 'draft', created_at timestamptz default now(), submitted_at timestamptz);
alter table intake_requests add column if not exists submitted_contact jsonb;
create table if not exists intake_invites(token_hash text primary key, request_id text not null references intake_requests, used boolean not null default false, expires_at bigint not null);
create table if not exists intake_sessions(token_hash text primary key, csrf text not null, request_id text not null references intake_requests, expires_at bigint not null);
create table if not exists intake_items(seq bigserial unique, id text not null, request_id text not null references intake_requests, body jsonb not null, primary key(request_id,id));
alter table intake_items add column if not exists pricing jsonb;
alter table intake_items add column if not exists order_id text;
alter table intake_items add column if not exists processed_quantity integer not null default 0;
create table if not exists intake_allocations(request_id text not null,item_id text not null,order_id text not null,quantity integer not null,primary key(request_id,item_id,order_id));
create table if not exists intake_uploads(id text not null, request_id text not null references intake_requests, fingerprint text not null, total integer not null, mime text, ready boolean not null default false, original bytea, thumbnail bytea, primary key(request_id,id));
alter table intake_uploads add column if not exists image_hash text;
create table if not exists intake_chunks(request_id text not null, upload_id text not null, idx integer not null, digest text not null, bytes bytea not null, primary key(request_id,upload_id,idx), foreign key(request_id,upload_id) references intake_uploads(request_id,id));
`);
  return db;
}
const identifier = (v: unknown) => {
  const s = text(v, 100);
  if (!/^[a-zA-Z0-9-]{8,100}$/.test(s)) throw Error("INVALID_ID");
  return s;
};
export function productLink(v: unknown) {
  if (v === undefined || v === "") return "";
  const s = text(v, 3000),
    u = new URL(s);
  if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
    throw Error("INVALID_PRODUCT_LINK");
  return u.href;
}
export async function intakeAdmin(
  request: Request,
  segments: string[],
  actor: Profile,
) {
  if (actor.role !== "admin") throw Error("FORBIDDEN");
  const db = await intakeSchema();
  const path = segments.join("/");
  if (path === "archive-queue" && request.method === "GET") {
    if (!operationsContext()) return reply({ pending: 0, isolated: true });
    return reply({
      pending: (
        await db.query<{ pending: number }>(
          "select count(*)::int pending from intake_uploads where ready=true and (original is not null or thumbnail is not null)",
        )
      ).rows[0].pending,
    });
  }
  if (path === "archive-queue" && request.method === "POST") {
    if (!operationsContext())
      return reply({ processed: 0, confirmed: 0, isolated: true });
    const { connection } = await (
      await import("../telegram-settings")
    ).readTelegramSettings();
    if (!connection) throw Error("ORIGINAL_TELEGRAM_ARCHIVE_REQUIRED");
    return reply(
      await (
        await import("./intake-archive")
      ).retryIntakeArchives(db, connection),
    );
  }
  if (path === "invite" && request.method === "POST") {
    const input = await body(request),
      state = await readState(),
      customer = state.data.customers.find((c) => c.id === input.customerId);
    if (!customer) throw Error("CUSTOMER_NOT_FOUND");
    const token = randomBytes(32).toString("hex");
    const id = input.requestId ? identifier(input.requestId) : randomUUID();
    await db.transaction(async (tx) => {
      await tx.query(
        "insert into intake_requests(id,customer_id) values($1,$2) on conflict do nothing",
        [id, customer.id],
      );
      const r = await tx.query<{ customer_id: string; state: string }>(
        "select customer_id,state from intake_requests where id=$1 for update",
        [id],
      );
      if (
        r.rows[0]?.customer_id !== customer.id ||
        !["draft", "submitted"].includes(r.rows[0]?.state || "")
      )
        throw Error("REQUEST_NOT_EDITABLE");
      await tx.query("delete from intake_invites where request_id=$1", [id]);
      await tx.query(
        "insert into intake_invites(token_hash,request_id,expires_at) values($1,$2,$3)",
        [hash(token), id, Date.now() + 7 * 86400000],
      );
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        [actor.id, "intake.invite", id],
      );
    });
    return reply({
      confirmed: true,
      requestId: id,
      customerName: customer.name,
      phone: customer.phone,
      path: "/development/submit#token=" + token,
    });
  }
  if (path === "share" && request.method === "POST") {
    const p = await body(request),
      path = text(p.path, 200);
    if (!/^\/development\/submit#token=[a-f0-9]{64}$/.test(path))
      throw Error("INVALID_LINK");
    const invite = await db.query<{ customer_id: string }>(
      "select r.customer_id from intake_invites i join intake_requests r on r.id=i.request_id where i.token_hash=$1 and i.used=false and i.expires_at>$2",
      [hash(path.split("#token=")[1]), Date.now()],
    );
    const c = (await readState()).data.customers.find(
      (c) => c.id === invite.rows[0]?.customer_id,
    );
    if (!c) throw Error("INVITE_EXPIRED_OR_USED");
    const phone = intakeWhatsAppPhone(c.phone);
    if (!phone) throw Error("INVALID_PHONE");
    return reply(
      buildWhatsAppShare({
        phone,
        message: `مرحبًا ${c.name}، أرسلي الصور والروابط في طلبك الخاص لدى ASOOM WORLDS: ${new URL(path, request.headers.get("origin")!).href}`,
        hasAttachment: false,
      }),
    );
  }
  if (path === "basket-review" && request.method === "POST") {
    const p = await body(request),
      requestId = identifier(p.requestId),
      itemId = identifier(p.itemId);
    const lines = p.lines;
    if (!Array.isArray(lines) || !lines.length || lines.length > 100)
      throw Error("INVALID_LINES");
    await db.transaction(async (tx) => {
      const req = await tx.query<{ state: string }>(
        "select state from intake_requests where id=$1 for update",
        [requestId],
      );
      if (req.rows[0]?.state !== "submitted")
        throw Error("SUBMIT_REQUEST_FIRST");
      const row = (
        await tx.query<{ body: Record<string, unknown> }>(
          "select body from intake_items where request_id=$1 and id=$2 and pricing is null and order_id is null for update",
          [requestId, itemId],
        )
      ).rows[0];
      const cartUrl = sharedCart(row?.body.cartUrl);
      if (!row || !cartUrl || row.body.name)
        throw Error("CART_ALREADY_REVIEWED");
      const keys = new Set<string>();
      for (const [n, line] of lines.entries()) {
        const name = text(line.name, 160),
          size = text(line.size, 80),
          color = text(line.color, 80),
          quantity = Number(line.quantity);
        if (
          !Number.isSafeInteger(quantity) ||
          quantity < 1 ||
          quantity > 1000000
        )
          throw Error("INVALID_QUANTITY");
        const key = cartLineKey({ cartUrl, name, size, color });
        if (!key || keys.has(key)) throw Error("DUPLICATE_CART_PRODUCT");
        keys.add(key);
        const product = {
          ...(n === 0 ? row.body : { url: "", uploadId: "", note: "" }),
          name,
          color,
          size,
          quantity,
          cartUrl,
        };
        if (!n)
          await tx.query(
            "update intake_items set body=$1 where request_id=$2 and id=$3",
            [JSON.stringify(product), requestId, itemId],
          );
        else
          await tx.query(
            "insert into intake_items(id,request_id,body) values($1,$2,$3)",
            [randomUUID(), requestId, JSON.stringify(product)],
          );
      }
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        [actor.id, "intake.basket.review", itemId],
      );
    });
    return reply({ confirmed: true });
  }
  if (path === "price" && request.method === "POST") {
    const p = await body(request),
      requestId = identifier(p.requestId),
      itemId = identifier(p.itemId),
      currency = text(p.currency, 3);
    if (!["SAR", "YER", "USD"].includes(currency))
      throw Error("INVALID_CURRENCY");
    const price = exact(currency, p.unitPrice);
    if (units(price.minor) <= BigInt(0))
      throw Error("POSITIVE_REVIEWED_PRICE_REQUIRED");
    const pricing = {
      currency,
      minor: price.minor,
      name: text(p.name, 160),
      by: actor.id,
      at: new Date().toISOString(),
    };
    const extracted = (await readState()).intelligence?.library[
      requestId + ":" + itemId
    ];
    await db.transaction(async (tx) => {
      const req = await tx.query<{ state: string }>(
        "select state from intake_requests where id=$1 for update",
        [requestId],
      );
      if (req.rows[0]?.state !== "submitted")
        throw Error("SUBMIT_REQUEST_FIRST");
      // Saving the reviewed suggestion adopts only missing public metadata, never the customer's variant.
      const row = (
        await tx.query<{ body: Record<string, unknown> }>(
          "select body from intake_items where request_id=$1 and id=$2 for update",
          [requestId, itemId],
        )
      ).rows[0];
      if (row?.body.cartUrl && !row.body.name) throw Error("REVIEW_CART_FIRST");
      if (row && extracted) {
        const product = { ...row.body };
        for (const key of [
          "name",
          "sku",
          "referencePrice",
          "referenceCurrency",
        ] as const)
          if (!product[key] && extracted[key]) product[key] = extracted[key];
        await tx.query(
          "update intake_items set body=$1 where request_id=$2 and id=$3",
          [JSON.stringify(product), requestId, itemId],
        );
      }
      const changed = await tx.query(
        "update intake_items set pricing=$1 where request_id=$2 and id=$3 and order_id is null returning id",
        [JSON.stringify(pricing), requestId, itemId],
      );
      if (!changed.rows.length) throw Error("ITEM_ALREADY_ORDERED_OR_MISSING");
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        [actor.id, "intake.price", itemId],
      );
    });
    return reply({ confirmed: true });
  }
  if (
    path === "archive-next" &&
    request.method === "POST" &&
    operationsContext()
  ) {
    const p = await body(request),
      requestId = identifier(p.requestId),
      currency = text(p.currency, 3);
    const uploads = await db.query<{ upload_id: string }>(
      "select distinct i.body->>'uploadId' upload_id from (select body from intake_items where request_id=$1 and processed_quantity < (body->>'quantity')::int and pricing->>'currency'=$2 order by seq limit 25) i join intake_uploads u on u.request_id=$1 and u.id=i.body->>'uploadId' where u.archived_path is null order by upload_id limit 1",
      [requestId, currency],
    );
    if (!uploads.rows.length) return reply({ confirmed: true, pending: false });
    const { connection } = await (
      await import("../telegram-settings")
    ).readTelegramSettings();
    if (!connection) throw Error("ORIGINAL_TELEGRAM_ARCHIVE_REQUIRED");
    await archiveIntakeUpload(
      db,
      requestId,
      uploads.rows[0].upload_id,
      actor,
      connection,
    );
    return reply({ confirmed: true, pending: true });
  }
  if (path === "create-order" && request.method === "POST") {
    const p = await body(request),
      requestId = identifier(p.requestId),
      orderId = identifier(p.orderId),
      currency = text(p.currency, 3),
      departmentId = text(p.departmentId);
    const result = await db.transaction(async (tx) => {
      const previous = await tx.query<{
        result: unknown;
        fingerprint: string;
        actor: string;
      }>("select result,fingerprint,actor from commands where key=$1", [
        orderId,
      ]);
      const fingerprint = hash(JSON.stringify(p));
      if (previous.rows[0]) {
        if (
          previous.rows[0].actor !== actor.id ||
          previous.rows[0].fingerprint !== fingerprint
        )
          throw Error("OPERATION_REUSED");
        return previous.rows[0].result;
      }
      const req = await tx.query<{ state: string; customer_id: string }>(
        "select state,customer_id from intake_requests where id=$1 for update",
        [requestId],
      );
      if (req.rows[0]?.state !== "submitted")
        throw Error("SUBMIT_REQUEST_FIRST");
      const selected = await tx.query<{
        id: string;
        body: ProductAttributes & {
          uploadId: string;
          cartUrl?: string;
          url: string;
          quantity: number;
          note: string;
        };
        pricing: { currency: string; minor: string; name: string };
        processed_quantity: number;
      }>(
        "select id,body,pricing,processed_quantity from intake_items where request_id=$1 and processed_quantity < (body->>'quantity')::int and pricing->>'currency'=$2 order by seq limit 25 for update",
        [requestId, currency],
      );
      if (!selected.rows.length) throw Error("NO_REVIEWED_ITEMS");
      const workspace = await tx.query<{ body: State }>(
        "select body from workspace where id=1 for update",
      );
      const state = workspace.rows[0].body;
      let totalMinor = BigInt(0);
      const items = [];
      const converted: {
        item: (typeof selected.rows)[number];
        quantity: number;
      }[] = [];
      let remainingQuantity = 10000;
      for (const item of selected.rows) {
        if (remainingQuantity === 0) break;
        let image: string | undefined;
        if (item.body.uploadId) {
          if (operationsContext()) {
            const ref = await tx.query<{ archived_path: string }>(
              "select u.archived_path from intake_uploads u join public.media_archive m on m.path=u.archived_path join public.media_archive o on o.path=u.original_archive_path where u.request_id=$1 and u.id=$2 and u.ready=true and m.status='sent' and m.file_id is not null and o.status='sent' and o.file_id is not null",
              [requestId, item.body.uploadId],
            );
            if (!ref.rows[0]) throw Error("ARCHIVE_REFERENCE_UNCONFIRMED");
            image = ref.rows[0].archived_path;
          } else {
            const original = await tx.query<{ thumbnail: Uint8Array }>(
              "select thumbnail from intake_uploads where request_id=$1 and id=$2 and ready=true",
              [requestId, item.body.uploadId],
            );
            if (!original.rows[0]) throw Error("MEDIA_NOT_FOUND");
            image = actor.id + "/" + randomUUID() + ".jpg";
            await tx.query(
              "insert into private_media(path,actor,bytes) values($1,$2,$3)",
              [image, actor.id, original.rows[0].thumbnail],
            );
          }
        }
        const quantity = Math.min(
          remainingQuantity,
          item.body.quantity - item.processed_quantity,
        );
        remainingQuantity -= quantity;
        converted.push({ item, quantity });
        totalMinor += units(item.pricing.minor) * BigInt(quantity);
        items.push({
          name: item.pricing.name,
          quantity,
          unitPrice: Number(
            moneyToDecimal(
              { currency, minor: item.pricing.minor },
              currencyExponent(currency),
            ),
          ),
          details: productDescription(item.body, item.id),
          ...(image ? { image } : {}),
        });
      }
      legacyCommand(state, actor, "order", {
        id: orderId,
        customerId: req.rows[0].customer_id,
        departmentId,
        pricingMode: "per_item",
        items,
        total: Number(
          moneyToDecimal(
            { currency, minor: totalMinor.toString() },
            currencyExponent(currency),
          ),
        ),
        currency,
        cost: null,
        initialPaid: 0,
        status: "pending",
        paymentMethod: "delivery",
      });
      const flow = state.flows[orderId];
      for (const [i, line] of flow.lines.entries()) {
        const link = sharedCart(converted[i].item.body.cartUrl);
        if (link) (flow.sharedCarts ??= {})[line.lineId] = link;
      }
      flow.products = Object.fromEntries(
        flow.lines.map((line, index) => [
          line.lineId,
          {
            ...safeProductAttributes(converted[index].item.body),
            url: converted[index].item.body.url,
          },
        ]),
      );
      state.revision++;
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(state),
      ]);
      for (const { item: row, quantity } of converted) {
        await tx.query(
          "update intake_items set order_id=$1,processed_quantity=processed_quantity+$4 where request_id=$2 and id=$3",
          [orderId, requestId, row.id, quantity],
        );
        await tx.query("insert into intake_allocations values($1,$2,$3,$4)", [
          requestId,
          row.id,
          orderId,
          quantity,
        ]);
      }
      const result = {
        confirmed: true,
        orderId,
        message:
          "حُفظت دفعة مراجعة من " +
          items.length +
          " منتجًا في الطلب الإداري، دون اعتماد فاتورة أو تحصيل تلقائي. بقيت المنتجات الأخرى في نفس طلب الاستقبال.",
      };
      await tx.query(
        "insert into commands(key,actor,fingerprint,result) values($1,$2,$3,$4)",
        [orderId, actor.id, fingerprint, JSON.stringify(result)],
      );
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        [actor.id, "intake.create-order", orderId],
      );
      return result;
    });
    return reply(result);
  }
  if (path === "requests" && request.method === "GET") {
    const params = new URL(request.url).searchParams;
    const cursor = Number(params.get("cursor") || 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0)
      throw Error("INVALID_CURSOR");
    const customerId = params.get("customerId")
      ? identifier(params.get("customerId"))
      : null;
    const rows = await db.query<{
      id: string;
      customer_id: string;
      state: string;
      count: number;
      created_at: string;
      submitted_at: string | null;
    }>(
      `select r.id,r.customer_id,r.state,r.created_at,r.submitted_at,(select count(*)::int from intake_items i where i.request_id=r.id) as count from intake_requests r where ($1::text is null or r.customer_id::text=$1::text) order by r.created_at desc,r.id desc limit 51 offset $2`,
      [customerId, cursor],
    );
    const state = await readState();
    return reply({
      nextCursor: rows.rows.length > 50 ? cursor + 50 : null,
      requests: rows.rows.slice(0, 50).map((r) => ({
        ...r,
        customerName:
          state.data.customers.find((c) => c.id === r.customer_id)?.name ||
          "العميلة",
      })),
    });
  }
  if (segments[0] === "request" && segments[1] && request.method === "GET")
    return intakePage(request, identifier(segments[1]), true);
  if (
    segments[0] === "media" &&
    segments[1] &&
    segments[2] &&
    request.method === "GET"
  )
    return imageResponse(
      identifier(segments[1]),
      identifier(segments[2]),
      segments[3] === "original",
    );
  if (path === "revoke" && request.method === "POST") {
    const input = await body(request),
      id = identifier(input.requestId);
    await db.transaction(async (tx) => {
      await tx.query("select id from intake_requests where id=$1 for update", [
        id,
      ]);
      await tx.query("delete from intake_invites where request_id=$1", [id]);
      await tx.query("delete from intake_sessions where request_id=$1", [id]);
      await tx.query(
        "delete from customer_sessions where order_id in(select order_id from intake_allocations where request_id=$1)",
        [id],
      );
      const allocations = await tx.query<{ order_id: string }>(
        "select distinct order_id from intake_allocations where request_id=$1",
        [id],
      );
      if (allocations.rows.length) {
        const state = (
          await tx.query<{ body: State }>(
            "select body from workspace where id=1 for update",
          )
        ).rows[0].body;
        state.customerLinks = state.customerLinks?.filter(
          (l) => !allocations.rows.some((a) => a.order_id === l.orderId),
        );
        state.revision++;
        await tx.query("update workspace set body=$1 where id=1", [
          JSON.stringify(state),
        ]);
      }
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        [actor.id, "intake.revoke", id],
      );
    });
    return reply({ confirmed: true });
  }
  return reply({ error: "NOT_FOUND" }, 404);
}
async function intakePage(request: Request, id: string, admin = false) {
  const db = await intakeSchema();
  const result = await db.query<{
    id: string;
    customer_id: string;
    state: string;
    contact?: { name: string; phone: string };
  }>(
    "select id,customer_id,state,to_jsonb(r)->'submitted_contact' as contact from intake_requests r where id=$1",
    [id],
  );
  const r = result.rows[0];
  if (!r) throw Error("REQUEST_NOT_FOUND");
  const state = await readState(),
    customer = state.data.customers.find((c) => c.id === r.customer_id);
  const cursor = Number(new URL(request.url).searchParams.get("cursor") || 0);
  if (!Number.isSafeInteger(cursor) || cursor < 0)
    throw Error("INVALID_CURSOR");
  const items = await db.query<{
    seq: number;
    id: string;
    body: Record<string, unknown>;
    pricing?: Record<string, unknown>;
    order_id?: string;
    processed_quantity: number;
  }>(
    "select seq,id,body,pricing,order_id,processed_quantity from intake_items where request_id=$1 and seq>$2 order by seq limit 25",
    [id, cursor],
  );
  const orderCursor = Number(
    new URL(request.url).searchParams.get("ordersCursor") || 0,
  );
  if (!Number.isSafeInteger(orderCursor) || orderCursor < 0)
    throw Error("INVALID_CURSOR");
  const allocations = await db.query<{ order_id: string }>(
    "select distinct order_id from intake_allocations where request_id=$1 order by order_id limit 26 offset $2",
    [id, orderCursor],
  );
  const owned = allocations.rows
    .slice(0, 25)
    .map((a) =>
      state.data.orders.find(
        (o) => o.id === a.order_id && o.customerId === r.customer_id,
      ),
    )
    .filter((o): o is NonNullable<typeof o> => !!o);
  const count = await db.query<{ count: number }>(
    "select count(*)::int as count from intake_items where request_id=$1",
    [id],
  );
  return reply({
    requestId: id,
    customerName: customer?.name || "العميلة",
    ...(admin && r.contact ? { contact: r.contact } : {}),
    state: r.state,
    count: count.rows[0].count,
    ordersNextCursor: allocations.rows.length > 25 ? orderCursor + 25 : null,
    orders: owned.map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      approved: !!state.flows[o.id]?.approved,
      total:
        moneyToDecimal(
          state.flows[o.id]?.price.netTotal || exact(o.currency, o.total),
          currencyExponent(o.currency),
        ) +
        " " +
        o.currency,
    })),
    items: items.rows.map((i) => ({
      id: i.id,
      ...i.body,
      seq: i.seq,
      ...(admin
        ? {
            pricing: i.pricing,
            orderId: i.order_id,
            processedQuantity: i.processed_quantity,
          }
        : {}),
      ...(i.body.uploadId
        ? {
            imageUrl: `/api/operations/intake/${admin ? "admin/media/" + id : "customer/media"}/${i.body.uploadId}`,
          }
        : {}),
    })),
    nextCursor: items.rows.length === 25 ? items.rows.at(-1)!.seq : null,
  });
}
async function imageResponse(requestId: string, id: string, original = false) {
  const db = await intakeSchema();
  const row = await db.query<{
    original: Uint8Array;
    thumbnail: Uint8Array;
    mime: string;
    archived_path?: string;
    original_archive_path?: string;
  }>(
    operationsContext()
      ? "select original,thumbnail,mime,archived_path,original_archive_path from intake_uploads where request_id=$1 and id=$2 and ready=true"
      : "select original,thumbnail,mime from intake_uploads where request_id=$1 and id=$2 and ready=true",
    [requestId, id],
  );
  if (!row.rows[0]) throw Error("MEDIA_NOT_FOUND");
  const archivePath = original
    ? row.rows[0].original_archive_path
    : row.rows[0].archived_path;
  if (operationsContext() && archivePath) {
    const { connection } = await (
      await import("../telegram-settings")
    ).readTelegramSettings();
    if (!connection) throw Error("ORIGINAL_TELEGRAM_ARCHIVE_REQUIRED");
    return (await import("./customer-image")).confirmedCustomerImage(
      db,
      archivePath,
      connection,
      fetch,
      { original },
    );
  }
  if (!(original ? row.rows[0].original : row.rows[0].thumbnail))
    throw Error("MEDIA_UNAVAILABLE");
  return new Response(
    Buffer.from(original ? row.rows[0].original : row.rows[0].thumbnail),
    {
      headers: {
        "Content-Type": original ? row.rows[0].mime : "image/jpeg",
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
        ...(original
          ? { "Content-Disposition": 'attachment; filename="original-image"' }
          : {}),
      },
    },
  );
}
export async function intakeCustomer(request: Request, segments: string[]) {
  if (request.method !== "GET") sameOrigin(request);
  const db = await intakeSchema(),
    path = segments.join("/");
  if (path === "exchange" && request.method === "POST") {
    const input = await body(request),
      token = text(input.token, 100),
      session = randomBytes(32).toString("hex"),
      csrf = randomBytes(32).toString("hex");
    await db.transaction(async (tx) => {
      const invite = await tx.query<{ request_id: string }>(
        "update intake_invites set used=true where token_hash=$1 and used=false and expires_at>$2 returning request_id",
        [hash(token), Date.now()],
      );
      if (!invite.rows.length) throw Error("UNAUTHORIZED");
      await tx.query("insert into intake_sessions values($1,$2,$3,$4)", [
        hash(session),
        csrf,
        invite.rows[0].request_id,
        Date.now() + 7 * 86400000,
      ]);
    });
    return reply({ csrf }, 200, {
      "Set-Cookie": `${COOKIE}=${session}; HttpOnly; Path=/api/operations/intake/customer; Max-Age=604800${cookieAttributes(request)}`,
    });
  }
  const token = (request.headers.get("cookie") || "")
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
  if (!token) throw Error("UNAUTHORIZED");
  const row = await db.query<{ csrf: string; request_id: string }>(
    "select csrf,request_id from intake_sessions where token_hash=$1 and expires_at>$2",
    [hash(token), Date.now()],
  );
  const session = row.rows[0];
  if (!session) throw Error("UNAUTHORIZED");
  const id = session.request_id;
  if (
    request.method !== "GET" &&
    request.headers.get("x-asoom-csrf") !== session.csrf
  )
    throw Error("CSRF_DENIED");
  if (path === "session" && request.method === "GET")
    return reply({
      csrf: session.csrf,
      requestId: id,
      chunkSize: CHUNK,
      fileLimit: FILE_LIMIT,
    });
  if (path === "request" && request.method === "GET")
    return intakePage(request, id);
  if (request.method === "POST" && (path === "lookup" || path === "quote")) {
    const p = await body(request),
      url = productLink(p.url);
    const row = (
      await db.query<{ customer_id: string }>(
        "select customer_id from intake_requests where id=$1 and state='draft'",
        [id],
      )
    ).rows[0];
    if (!row) throw Error("REQUEST_NOT_EDITABLE");
    if (operationsContext()) {
      const { rateLimit } = await import("../server");
      await rateLimit(
        request,
        path === "lookup" ? "supplier-analysis" : "intake-quote",
        path === "lookup" ? 12 : 100,
        60,
        id,
      );
    }
    if (path === "lookup" && sharedCart(url)) return reply({});
    if (path === "lookup")
      return supplierAnalysisBudget.run(id, async () =>
        reply(await supplierCard(url, id)),
      );
    const product = safeProductAttributes(p);
    const key = canonicalProduct(url) || product.sku || "";
    const { rows } = await db.query<{ policy: PricingPolicy | null }>(
      `select coalesce(p->($1::text),p->($2::text),p->'global') as policy from (select body->'intelligence'->'policies' as p from workspace where id=1) settings`,
      ["product:" + key, "customer:" + row.customer_id],
    );
    return reply({
      quote: customerQuote(
        rows[0]?.policy,
        product.referencePrice,
        product.referenceCurrency,
      ),
    });
  }
  if (segments[0] === "media" && segments[1] && request.method === "GET")
    return imageResponse(id, identifier(segments[1]));
  if (path === "upload/archive" && request.method === "POST") {
    const p = await body(request),
      uploadId = identifier(p.id);
    if (!operationsContext())
      return reply({ confirmed: true, archive: "isolated-local-test-only" });
    const { connection } = await (
      await import("../telegram-settings")
    ).readTelegramSettings();
    if (!connection) throw Error("ORIGINAL_TELEGRAM_ARCHIVE_REQUIRED");
    await archiveScopedIntakeUpload(db, id, uploadId, connection);
    return reply({
      confirmed: true,
      archive: "telegram-original-and-display-confirmed",
      temporaryBytesRemoved: true,
    });
  }
  if (path === "logout" && request.method === "POST") {
    await db.query("delete from intake_sessions where token_hash=$1", [
      hash(token),
    ]);
    return reply({ confirmed: true }, 200, {
      "Set-Cookie": `${COOKIE}=; HttpOnly; Path=/api/operations/intake/customer; Max-Age=0${cookieAttributes(request)}`,
    });
  }
  if (path === "open-order" && request.method === "POST") {
    const p = await body(request),
      orderId = identifier(p.orderId);
    return db.transaction(async (tx) => {
      await tx.query("select id from intake_requests where id=$1 for update", [
        id,
      ]);
      const active = await tx.query(
        "select 1 from intake_sessions where token_hash=$1 and request_id=$2 and expires_at>$3",
        [hash(token), id, Date.now()],
      );
      if (!active.rows.length) throw Error("UNAUTHORIZED");
      const allowed = await tx.query<{ customer_id: string }>(
        "select r.customer_id from intake_requests r join intake_allocations a on a.request_id=r.id where r.id=$1 and a.order_id=$2 limit 1",
        [id, orderId],
      );
      const state = (
        await tx.query<{ body: State }>("select body from workspace where id=1")
      ).rows[0].body;
      const order = state.data.orders.find(
        (o) =>
          o.id === orderId && o.customerId === allowed.rows[0]?.customer_id,
      );
      if (!order || !state.flows[order.id]?.approved)
        throw Error("APPROVED_OWN_ORDER_REQUIRED");
      const orderToken = randomBytes(32).toString("hex"),
        csrf = randomBytes(32).toString("hex");
      await tx.query(
        "insert into customer_sessions(token_hash,csrf,order_id,expires_at) values($1,$2,$3,$4)",
        [hash(orderToken), csrf, order.id, Date.now() + 28800000],
      );
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        ["intake-customer", "intake.order-session.opened", order.id],
      );
      return reply({ path: "/development/request" }, 200, {
        "Set-Cookie": `asoom_local_customer=${orderToken}; HttpOnly; Path=/api/operations/customer; Max-Age=28800${cookieAttributes(request)}`,
      });
    });
  }
  // Lock the intake request around every mutation, so final submit cannot race new products/chunks.
  return db.transaction(async (tx) => {
    const current = await tx.query<{ state: string }>(
      "select state from intake_requests where id=$1 for update",
      [id],
    );
    if (current.rows[0]?.state !== "draft") throw Error("REQUEST_NOT_EDITABLE");
    if (path === "upload/init" && request.method === "POST") {
      const p = await body(request),
        upload = identifier(p.id),
        size = Number(p.size);
      if (
        !Number.isSafeInteger(size) ||
        size < 4 ||
        size > FILE_LIMIT ||
        !/^([a-f0-9]{64})$/.test(String(p.sha256))
      )
        throw Error("INVALID_FILE");
      const known = await tx.query(
        "select 1 from intake_uploads where request_id=$1 and id=$2",
        [id, upload],
      );
      if (!known.rows.length) {
        // The request is already row-locked: concurrent init calls cannot bypass
        // this durable temporary-storage reservation. Confirmed archives free it.
        const usage = (
          await tx.query<{ files: number; bytes: string }>(
            "select count(*)::int as files,coalesce(sum(total),0)::text as bytes from intake_uploads where request_id=$1 and (ready=false or original is not null or thumbnail is not null)",
            [id],
          )
        ).rows[0];
        if (
          usage.files >= 20 ||
          BigInt(usage.bytes) + BigInt(size) > BigInt(100 * 1024 * 1024)
        )
          throw Error("INTAKE_MEDIA_QUOTA");
      }
      await tx.query(
        "insert into intake_uploads(id,request_id,total,fingerprint) values($1,$2,$3,$4) on conflict do nothing",
        [upload, id, size, p.sha256],
      );
      const exists = await tx.query<{
        total: number;
        fingerprint: string;
        ready: boolean;
      }>(
        "select total,fingerprint,ready from intake_uploads where request_id=$1 and id=$2",
        [id, upload],
      );
      if (
        exists.rows[0].total !== size ||
        exists.rows[0].fingerprint !== p.sha256
      )
        throw Error("UPLOAD_REUSED");
      const chunks = await tx.query<{ idx: number }>(
        "select idx from intake_chunks where request_id=$1 and upload_id=$2",
        [id, upload],
      );
      return reply({
        confirmed: true,
        ready: exists.rows[0].ready,
        chunkSize: CHUNK,
        received: chunks.rows.map((c) => c.idx),
      });
    }
    if (
      segments[0] === "upload" &&
      segments[1] &&
      segments[2] === "chunk" &&
      request.method === "PUT"
    ) {
      const upload = identifier(segments[1]),
        idx = Number(segments[3]);
      const u = await tx.query<{ total: number; ready: boolean }>(
        "select total,ready from intake_uploads where request_id=$1 and id=$2",
        [id, upload],
      );
      if (
        !u.rows[0] ||
        u.rows[0].ready ||
        !Number.isSafeInteger(idx) ||
        idx < 0 ||
        idx >= Math.ceil(u.rows[0].total / CHUNK)
      )
        throw Error("INVALID_CHUNK");
      if (!request.body) throw Error("INVALID_CHUNK");
      let bytes: Buffer;
      try {
        bytes = await readBoundedResponse(
          new Response(request.body, { headers: request.headers }),
          CHUNK,
          10000,
        );
      } catch {
        throw Error("CHUNK_LIMIT");
      }
      const length = bytes.length;
      if (length !== Math.min(CHUNK, u.rows[0].total - idx * CHUNK))
        throw Error("INVALID_CHUNK_SIZE");
      const digest = createHash("sha256").update(bytes).digest("hex");
      const old = await tx.query<{ digest: string }>(
        "select digest from intake_chunks where request_id=$1 and upload_id=$2 and idx=$3",
        [id, upload, idx],
      );
      if (old.rows[0] && old.rows[0].digest !== digest)
        throw Error("CHUNK_REUSED");
      await tx.query(
        "insert into intake_chunks values($1,$2,$3,$4,$5) on conflict do nothing",
        [id, upload, idx, digest, bytes],
      );
      return reply({ confirmed: true, index: idx, bytes: length });
    }
    if (path === "upload/complete" && request.method === "POST") {
      const p = await body(request),
        upload = identifier(p.id);
      const r = await tx.query<{
        total: number;
        fingerprint: string;
        ready: boolean;
      }>(
        "select total,fingerprint,ready from intake_uploads where request_id=$1 and id=$2",
        [id, upload],
      );
      const u = r.rows[0];
      if (!u) throw Error("UPLOAD_NOT_FOUND");
      if (u.ready) return reply({ confirmed: true });
      const chunks = await tx.query<{ bytes: Uint8Array }>(
        "select bytes from intake_chunks where request_id=$1 and upload_id=$2 order by idx",
        [id, upload],
      );
      const bytes = Buffer.concat(chunks.rows.map((c) => Buffer.from(c.bytes)));
      if (
        bytes.length !== u.total ||
        createHash("sha256").update(bytes).digest("hex") !== u.fingerprint
      )
        throw Error("UPLOAD_INCOMPLETE");
      const { thumbnail, mime } = await decodeRasterPreview(bytes, id, {
        formats: ["jpeg", "png", "webp", "heif"],
      });
      await tx.query(
        "update intake_uploads set original=$1,thumbnail=$2,mime=$3,ready=true,image_hash=$6 where request_id=$4 and id=$5",
        [
          bytes,
          thumbnail,
          mime,
          id,
          upload,
          await perceptualImageHash(thumbnail),
        ],
      );
      await tx.query(
        "delete from intake_chunks where request_id=$1 and upload_id=$2",
        [id, upload],
      );
      return reply({ confirmed: true });
    }
    // The request lock also serializes duplicate checks across tabs and retries.
    async function cartFields(p: Record<string, unknown>, itemId: string) {
      if (sharedCart(p.url)) throw Error("USE_CART_FIELD");
      if (!p.cartUrl) return {};
      const cartUrl = sharedCart(p.cartUrl);
      if (!cartUrl) throw Error("INVALID_SHARED_CART");
      const key = cartLineKey({
        ...safeProductAttributes(p),
        url: productLink(p.url),
        cartUrl,
      });

      const others = await tx.query<{
        body: Parameters<typeof cartLineKey>[0];
      }>(
        "select body from intake_items where request_id=$1 and id<>$2 and body->>'cartUrl' is not null",
        [id, itemId],
      );
      if (
        others.rows.some(
          ({ body }) =>
            cartKey(body.cartUrl) === cartKey(cartUrl) &&
            (!key || !cartLineKey(body) || cartLineKey(body) === key),
        )
      )
        throw Error("DUPLICATE_CART_PRODUCT");
      return { cartUrl };
    }
    if (path === "item" && request.method === "POST") {
      const p = await body(request),
        item = identifier(p.id),
        url = productLink(p.url),
        upload = p.uploadId ? identifier(p.uploadId) : "";
      if (!url && !upload && !p.cartUrl) throw Error("PHOTO_OR_LINK_REQUIRED");
      const quantity = Number(p.quantity || 1);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000)
        throw Error("INVALID_QUANTITY");
      if (upload) {
        const u = await tx.query(
          "select 1 from intake_uploads where request_id=$1 and id=$2 and ready=true",
          [id, upload],
        );
        if (!u.rows.length) throw Error("UPLOAD_INCOMPLETE");
      }
      const payload = {
        ...safeProductAttributes(p),
        ...(await cartFields(p, item)),
        url,
        uploadId: upload,
        quantity,
        note: typeof p.note === "string" ? p.note.slice(0, 2000) : "",
      };
      const old = await tx.query<{ body: unknown }>(
        "select body from intake_items where request_id=$1 and id=$2",
        [id, item],
      );
      if (
        old.rows.length &&
        JSON.stringify(old.rows[0].body) !==
          JSON.stringify(JSON.parse(JSON.stringify(payload)))
      ) {
        // jsonb canonical key order is not a fingerprint
        const previous = old.rows[0].body as typeof payload;
        if (
          previous.cartUrl !== payload.cartUrl ||
          previous.url !== url ||
          previous.uploadId !== upload ||
          previous.quantity !== quantity ||
          previous.note !== payload.note ||
          JSON.stringify(
            safeProductAttributes(
              previous as unknown as Record<string, unknown>,
            ),
          ) !== JSON.stringify(safeProductAttributes(payload))
        )
          throw Error("ITEM_REUSED");
      }
      await tx.query(
        "insert into intake_items(id,request_id,body) values($1,$2,$3) on conflict do nothing",
        [item, id, JSON.stringify(payload)],
      );
      return reply({ confirmed: true, id: item });
    }
    if (segments[0] === "item" && segments[1] && request.method === "PUT") {
      const itemId = identifier(segments[1]),
        p = await body(request);
      const row = await tx.query<{ body: Record<string, unknown> }>(
        "select body from intake_items where request_id=$1 and id=$2 for update",
        [id, itemId],
      );
      const previous = row.rows[0]?.body;
      if (!previous) throw Error("ITEM_NOT_FOUND");
      const revision = Number(previous.revision || 0);
      const quantity = Number(p.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000)
        throw Error("INVALID_QUANTITY");
      const url = productLink(p.url);
      if (!url && !previous.uploadId && !p.cartUrl && !previous.cartUrl)
        throw Error("PHOTO_OR_LINK_REQUIRED");
      const payload = {
        ...previous,
        ...safeProductAttributes(p),
        ...(await cartFields(
          { ...p, cartUrl: previous.cartUrl || p.cartUrl },
          itemId,
        )),
        url,
        quantity,
        note: typeof p.note === "string" ? p.note.slice(0, 2000) : "",
        revision: revision + 1,
      };
      if (p.expectedRevision !== revision) {
        // A lost response may be retried, but a changed/stale edit must never overwrite.
        const same =
          previous.cartUrl === payload.cartUrl &&
          previous.url === payload.url &&
          previous.quantity === payload.quantity &&
          previous.note === payload.note &&
          JSON.stringify(safeProductAttributes(previous)) ===
            JSON.stringify(safeProductAttributes(payload));
        if (p.expectedRevision === revision - 1 && same)
          return reply({ confirmed: true, revision });
        throw Error("ITEM_CHANGED_REFRESH_REQUIRED");
      }
      await tx.query(
        "update intake_items set body=$1 where request_id=$2 and id=$3",
        [JSON.stringify(payload), id, itemId],
      );
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        ["intake-customer", "intake.item.updated", itemId],
      );
      return reply({ confirmed: true, revision: revision + 1 });
    }
    if (segments[0] === "item" && segments[1] && request.method === "DELETE") {
      const itemId = identifier(segments[1]),
        p = await body(request);
      const row = await tx.query<{ body: Record<string, unknown> }>(
        "select body from intake_items where request_id=$1 and id=$2 for update",
        [id, itemId],
      );
      if (!row.rows[0]) return reply({ confirmed: true });
      if (p.expectedRevision !== Number(row.rows[0].body.revision || 0))
        throw Error("ITEM_CHANGED_REFRESH_REQUIRED");
      await tx.query("delete from intake_items where request_id=$1 and id=$2", [
        id,
        itemId,
      ]);
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        ["intake-customer", "intake.item.removed", itemId],
      );
      return reply({ confirmed: true });
    }
    if (path === "submit" && request.method === "POST") {
      const count = await tx.query<{ n: number }>(
        "select count(*)::int as n from intake_items where request_id=$1",
        [id],
      );
      if (!count.rows[0].n) throw Error("EMPTY_REQUEST");
      const contact = request.body ? (await body(request)).contact : null;
      if (contact != null) {
        if (typeof contact !== "object" || Array.isArray(contact))
          return reply({ error: "راجعي بيانات التواصل." }, 400);
        const c = contact as Record<string, unknown>;
        const name = typeof c.name === "string" ? c.name.trim() : "",
          phone =
            typeof c.phone === "string"
              ? c.phone
                  .trim()
                  .replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 1632))
                  .replace(/[۰-۹]/g, (x) => String(x.charCodeAt(0) - 1776))
                  .replace(/[ ()-]/g, "")
              : "";
        if (
          !name ||
          name.length > 100 ||
          Array.from(name).some((x) => x.charCodeAt(0) < 32) ||
          !/^\+?\d{7,15}$/.test(phone)
        )
          return reply({ error: "أدخلي الاسم ورقم هاتف صحيحًا." }, 400);
        await tx.query(
          "update intake_requests set state='submitted',submitted_at=now(),submitted_contact=$2::jsonb where id=$1",
          [id, JSON.stringify({ name, phone })],
        );
      } else
        await tx.query(
          "update intake_requests set state='submitted',submitted_at=now() where id=$1",
          [id],
        );
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        ["intake-customer", "intake.submit", id],
      );
      return reply({
        confirmed: true,
        message: "استلمت الإدارة طلبك للمراجعة؛ لم تصدر فاتورة أو عملية شراء.",
      });
    }
    return reply({ error: "NOT_FOUND" }, 404);
  });
}
