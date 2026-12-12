/**
 * P10 DB tests for migration 016_v2_delivery.sql.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "00000000-0000-4000-8000-000000000001";
const customer = "00000000-0000-4000-8000-000000000011";
const order = "00000000-0000-4000-8000-000000000021";
const all = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort();

before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
  for (const m of all) await db.exec(readFileSync(`supabase/migrations/${m}`, "utf8"));
  await db.exec(`insert into auth.users values('${owner}');
    insert into public.profiles(id,name,username,role,permissions)
      values('${owner}','مالك','owner','admin','{"add":true,"payment":true,"delete":true,"profit":true}');
    insert into public.customers(id,name,phone) values('${customer}','عميلة','967700000001');`);
  const dept = await db.query<{ id: string }>(
    `select id from public.departments where kind='fashion' limit 1`,
  );
  await db.query(
    `insert into public.orders(id,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,created_by)
     values($1,$2,$3,'منتج','M','SH-1',10,1000,700,'SAR','pending','full',$4)`,
    [order, customer, dept.rows[0].id, owner],
  );
});
after(async () => await db.close());

async function makeParcel(qty = 10, key = `pk-${Math.random()}`) {
  const r = await db.query<{ id: string }>(
    `insert into public.v2_parcels(order_id,parcel_key,quantity,created_by)
     values($1,$2,$3,$4) returning id`,
    [order, key, qty, owner],
  );
  return r.rows[0].id;
}

describe("migration 016 applies cleanly", () => {
  it("creates the five parcel tables", async () => {
    const r = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema='public' and table_name like 'v2_parcel%' order by table_name`,
    );
    assert.deepEqual(
      r.rows.map((x) => x.table_name),
      [
        "v2_parcel_corrections",
        "v2_parcel_deliveries",
        "v2_parcel_scans",
        "v2_parcel_tokens",
        "v2_parcels",
      ],
    );
  });
});

describe("B18 — QR token single-use", () => {
  it("blocks scanning the same token twice", async () => {
    const p = await makeParcel();
    await db.query(
      `insert into public.v2_parcel_tokens(token,parcel_id) values('TOKEN-ABCDEFGH',$1)`,
      [p],
    );
    await db.query(
      `insert into public.v2_parcel_scans(token,parcel_id,staff_id) values('TOKEN-ABCDEFGH',$1,$2)`,
      [p, owner],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_parcel_scans(token,parcel_id,staff_id) values('TOKEN-ABCDEFGH',$1,$2)`,
          [p, owner],
        ),
      /duplicate key|unique/i,
    );
  });
});

describe("B02 — strict forward-only stage transitions", () => {
  it("allows the next stage", async () => {
    const p = await makeParcel();
    await assert.doesNotReject(() =>
      db.query(`update public.v2_parcels set stage='preparing' where id=$1`, [p]),
    );
  });

  it("blocks skipping ahead", async () => {
    const p = await makeParcel();
    await assert.rejects(
      () => db.query(`update public.v2_parcels set stage='delivered' where id=$1`, [p]),
      /انتقال مرحلة طرد غير صالح/,
    );
  });

  it("blocks going backwards", async () => {
    const p = await makeParcel();
    await db.query(`update public.v2_parcels set stage='preparing' where id=$1`, [p]);
    await assert.rejects(
      () => db.query(`update public.v2_parcels set stage='received' where id=$1`, [p]),
      /انتقال مرحلة طرد غير صالح/,
    );
  });
});

describe("B18 — partial delivery accounting", () => {
  it("accumulates a partial delivery", async () => {
    const p = await makeParcel(10);
    await db.query(
      `insert into public.v2_parcel_deliveries(parcel_id,delivered_quantity,recorded_by)
       values($1,4,$2)`,
      [p, owner],
    );
    const r = await db.query<{ delivered_quantity: number }>(
      `select delivered_quantity from public.v2_parcels where id=$1`,
      [p],
    );
    assert.equal(r.rows[0].delivered_quantity, 4);
  });

  it("refuses a delivery that overflows the parcel", async () => {
    const p = await makeParcel(5);
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_parcel_deliveries(parcel_id,delivered_quantity,recorded_by)
           values($1,6,$2)`,
          [p, owner],
        ),
      /التسليم يتجاوز كمية الطرد/,
    );
  });

  it("counts damaged and missing toward the parcel cap", async () => {
    const p = await makeParcel(5);
    await db.query(
      `insert into public.v2_parcel_deliveries(parcel_id,delivered_quantity,damaged_quantity,missing_quantity,recorded_by)
       values($1,3,1,1,$2)`,
      [p, owner],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_parcel_deliveries(parcel_id,delivered_quantity,recorded_by)
           values($1,1,$2)`,
          [p, owner],
        ),
      /التسليم يتجاوز كمية الطرد/,
    );
  });
});

describe("B18 — corrections require a reason and never reopen", () => {
  it("refuses a correction with a short reason", async () => {
    const p = await makeParcel();
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_parcel_corrections(parcel_id,quantity,reason,corrected_by)
           values($1,1,'خطأ',$2)`,
          [p, owner],
        ),
      /v2_parcel_corrections_reason_check/,
    );
  });

  it("refuses a correction above delivered quantity", async () => {
    const p = await makeParcel();
    await db.query(
      `insert into public.v2_parcel_deliveries(parcel_id,delivered_quantity,recorded_by)
       values($1,2,$2)`,
      [p, owner],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_parcel_corrections(parcel_id,quantity,reason,corrected_by)
           values($1,3,'تصحيح خطأ فرز موثق من المشرف',$2)`,
          [p, owner],
        ),
      /التصحيح يتجاوز الكمية المسلّمة/,
    );
  });

  it("applies a valid correction downward", async () => {
    const p = await makeParcel();
    await db.query(
      `insert into public.v2_parcel_deliveries(parcel_id,delivered_quantity,recorded_by)
       values($1,5,$2)`,
      [p, owner],
    );
    await db.query(
      `insert into public.v2_parcel_corrections(parcel_id,quantity,reason,corrected_by)
       values($1,2,'تصحيح خطأ فرز موثق من المشرف',$2)`,
      [p, owner],
    );
    const r = await db.query<{ delivered_quantity: number }>(
      `select delivered_quantity from public.v2_parcels where id=$1`,
      [p],
    );
    assert.equal(r.rows[0].delivered_quantity, 3);
  });
});

describe("access control", () => {
  it("denies anon access to parcel tables", async () => {
    await db.exec("set role anon");
    await assert.rejects(() => db.query("select * from public.v2_parcels"));
    await db.exec("reset role");
  });
});
