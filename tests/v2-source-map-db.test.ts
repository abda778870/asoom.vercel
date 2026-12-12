/**
 * P11 DB tests for migration 017_v2_source_map.sql.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "00000000-0000-4000-8000-000000000001";
const customer = "00000000-0000-4000-8000-000000000011";
const order = "00000000-0000-4000-8000-000000000031";
const H = "a".repeat(64);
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

describe("migration 017 applies cleanly", () => {
  it("creates the three P11 tables", async () => {
    const r = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema='public' and (table_name like 'v2_source%' or table_name='v2_backups')
       order by table_name`,
    );
    assert.deepEqual(
      r.rows.map((x) => x.table_name),
      ["v2_backups", "v2_source_map", "v2_source_switches"],
    );
  });
});

describe("B01 — source map per order", () => {
  it("stores a source map entry", async () => {
    await db.query(
      `insert into public.v2_source_map(order_id,source,source_hash,line_keys)
       values($1,'legacy-json',$2,'["l1","l2"]'::jsonb)`,
      [order, H],
    );
    const r = await db.query<{ source: string }>(
      `select source from public.v2_source_map where order_id=$1`,
      [order],
    );
    assert.equal(r.rows[0].source, "legacy-json");
  });

  it("rejects a malformed source hash", async () => {
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_source_switches(from_source,to_source,switched_by) values('legacy-json','v2',$1)`,
          [owner],
        ).then(() =>
          db.query(
            `insert into public.v2_source_map(order_id,source,source_hash) values(gen_random_uuid(),'v2','bad')`,
          ),
        ),
      /violates|check/i,
    );
  });
});

describe("B25 — revert to legacy JSON after new work needs reconciliation", () => {
  it("blocks a revert with new operations and no reconciliation", async () => {
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_source_switches(from_source,to_source,v2_operations_since,switched_by)
           values('v2','legacy-json',5,$1)`,
          [owner],
        ),
      /v2_switch_reconciliation/,
    );
  });

  it("allows a revert with a documented reconciliation", async () => {
    await assert.doesNotReject(() =>
      db.query(
        `insert into public.v2_source_switches(from_source,to_source,v2_operations_since,reconciliation_by,reconciliation_note,switched_by)
         values('v2','legacy-json',5,$1,'تمت مصالحة جميع الفروق مع المالك',$1)`,
        [owner],
      ),
    );
  });

  it("allows a revert with zero new operations", async () => {
    await assert.doesNotReject(() =>
      db.query(
        `insert into public.v2_source_switches(from_source,to_source,v2_operations_since,switched_by)
         values('v2','legacy-json',0,$1)`,
        [owner],
      ),
    );
  });
});

describe("B25 — backup records are immutable", () => {
  it("refuses update and delete on backup records", async () => {
    const r = await db.query<{ id: string }>(
      `insert into public.v2_backups(format,content_sha256,created_by) values('asoom-v2-backup-1',$1,$2) returning id`,
      [H, owner],
    );
    await assert.rejects(
      () => db.query(`update public.v2_backups set legacy_preserved=false where id=$1`, [r.rows[0].id]),
      /غير قابل للتعديل أو الحذف/,
    );
    await assert.rejects(
      () => db.query(`delete from public.v2_backups where id=$1`, [r.rows[0].id]),
      /غير قابل للتعديل أو الحذف/,
    );
  });
});

describe("access control", () => {
  it("denies anon access to P11 tables", async () => {
    await db.exec("set role anon");
    await assert.rejects(() => db.query("select * from public.v2_source_map"));
    await db.exec("reset role");
  });
});
