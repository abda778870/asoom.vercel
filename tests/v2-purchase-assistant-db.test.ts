/**
 * P08 DB tests for migration 014_v2_purchase_assistant.sql.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "00000000-0000-4000-8000-000000000001";
const customer1 = "00000000-0000-4000-8000-000000000011";

const all = readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort();

before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
  for (const m of all) {
    const path = `supabase/migrations/${m}`;
    assert.ok(existsSync(path));
    await db.exec(readFileSync(path, "utf8"));
  }
  await db.exec(`insert into auth.users values('${owner}');
    insert into public.profiles(id,name,username,role,permissions)
      values('${owner}','مالك','owner','admin','{"add":true,"payment":true,"delete":true,"profit":true}');
    insert into public.customers(id,name,phone) values('${customer1}','عميلة','967700000001');`);
});
after(async () => await db.close());

async function makeList() {
  const r = await db.query<{ id: string }>(
    `insert into public.v2_purchase_lists(customer_id,created_by) values($1,$2) returning id`,
    [customer1, owner],
  );
  return r.rows[0].id;
}

describe("migration 014 applies cleanly", () => {
  it("creates the four assistant tables", async () => {
    const r = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema='public' and table_name in
         ('v2_purchase_lists','v2_purchase_list_items','v2_purchase_progress','v2_supplier_orders')
       order by table_name`,
    );
    assert.deepEqual(
      r.rows.map((x) => x.table_name),
      ["v2_purchase_list_items", "v2_purchase_lists", "v2_purchase_progress", "v2_supplier_orders"],
    );
  });

  it("has no column capable of storing secrets or browser state", async () => {
    const r = await db.query<{ column_name: string; table_name: string }>(
      `select column_name, table_name from information_schema.columns
       where table_schema='public' and table_name like 'v2_purchase%' or table_name='v2_supplier_orders'`,
    );
    const forbidden = /cookie|token|authorization|password|card|cvv|dom|html|screenshot|session/i;
    const bad = r.rows.filter((c) => forbidden.test(c.column_name));
    assert.deepEqual(bad, []);
  });

  it("enforces unique item keys per list", async () => {
    const l = await makeList();
    await db.query(
      `insert into public.v2_purchase_list_items(list_id,item_key,sku,title,quantity,currency)
       values($1,'k1','SKU','منتج',1,'SAR')`,
      [l],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_purchase_list_items(list_id,item_key,sku,title,quantity,currency)
           values($1,'k1','SKU2','منتج2',1,'SAR')`,
          [l],
        ),
      /duplicate key|unique/i,
    );
  });
});

describe("B12 — supplier order cannot be recorded before confirmation", () => {
  it("blocks a supplier order while progress is cart-populated", async () => {
    const l = await makeList();
    await db.query(
      `insert into public.v2_purchase_progress(list_id,state,last_confirmed_step)
       values($1,'cart-populated','added-to-cart')`,
      [l],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_supplier_orders(list_id,supplier_order_ref,recorded_by)
           values($1,'ORD-1',$2)`,
          [l, owner],
        ),
      /لا يمكن تسجيل طلب مزود قبل تأكيد الشراء/,
    );
  });

  it("blocks a supplier order with no progress row", async () => {
    const l = await makeList();
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_supplier_orders(list_id,supplier_order_ref,recorded_by)
           values($1,'ORD-X',$2)`,
          [l, owner],
        ),
      /لا يمكن تسجيل طلب مزود قبل تأكيد الشراء/,
    );
  });

  it("allows a supplier order once progress is order-confirmed", async () => {
    const l = await makeList();
    await db.query(
      `insert into public.v2_purchase_progress(list_id,state,last_confirmed_step)
       values($1,'order-confirmed','order-confirmed')`,
      [l],
    );
    await assert.doesNotReject(() =>
      db.query(
        `insert into public.v2_supplier_orders(list_id,supplier_order_ref,recorded_by)
         values($1,'ORD-OK',$2)`,
        [l, owner],
      ),
    );
  });
});

describe("access control", () => {
  it("denies anon access to assistant tables", async () => {
    await db.exec("set role anon");
    await assert.rejects(() => db.query("select * from public.v2_purchase_lists"));
    await db.exec("reset role");
  });
});
