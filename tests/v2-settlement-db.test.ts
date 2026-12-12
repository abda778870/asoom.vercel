/**
 * P09 DB tests for migration 015_v2_settlement.sql.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "00000000-0000-4000-8000-000000000001";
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
      values('${owner}','مالك','owner','admin','{"add":true,"payment":true,"delete":true,"profit":true}');`);
});
after(async () => await db.close());

describe("migration 015 applies cleanly", () => {
  it("creates the settlement tables", async () => {
    const r = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema='public' and (table_name like 'v2_supplier%' or table_name in
         ('v2_returns','v2_refund_obligations','v2_wallet_movements','v2_shared_cost_allocations'))
       order by table_name`,
    );
    assert.deepEqual(
      r.rows.map((x) => x.table_name),
      [
        "v2_refund_obligations",
        "v2_returns",
        "v2_shared_cost_allocations",
        "v2_supplier_invoice_lines",
        "v2_supplier_invoices",
        "v2_supplier_orders",
        "v2_wallet_movements",
      ],
    );
  });
});

describe("B16 — refund obligation uniqueness and immutability", () => {
  it("blocks a duplicate side+key obligation", async () => {
    await db.query(
      `insert into public.v2_refund_obligations(side,obligation_key,amount,currency)
       values('customer','ret-1','1800','SAR')`,
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_refund_obligations(side,obligation_key,amount,currency)
           values('customer','ret-1','1800','SAR')`,
        ),
      /duplicate key|unique/i,
    );
  });

  it("allows the same key on the supplier side", async () => {
    await assert.doesNotReject(() =>
      db.query(
        `insert into public.v2_refund_obligations(side,obligation_key,amount,currency)
         values('supplier','ret-1','1800','SAR')`,
      ),
    );
  });

  it("refuses deleting an obligation", async () => {
    const r = await db.query<{ id: string }>(
      `insert into public.v2_refund_obligations(side,obligation_key,amount,currency)
       values('customer','del-test','100','SAR') returning id`,
    );
    await assert.rejects(
      () => db.query(`delete from public.v2_refund_obligations where id=$1`, [r.rows[0].id]),
      /غير قابل للحذف/,
    );
  });

  it("refuses changing the obligation amount", async () => {
    const r = await db.query<{ id: string }>(
      `insert into public.v2_refund_obligations(side,obligation_key,amount,currency)
       values('customer','amt-test','100','SAR') returning id`,
    );
    await assert.rejects(
      () => db.query(`update public.v2_refund_obligations set amount='999' where id=$1`, [r.rows[0].id]),
      /لا يمكن تعديل هوية التزام الاسترداد أو مبلغه/,
    );
  });
});

describe("B17 — wallet ledger", () => {
  it("derives the balance from movements", async () => {
    await db.query(
      `insert into public.v2_wallet_movements(currency,kind,amount,created_by)
       values('SAR','deposit','10000',$1),('SAR','deposit','5000',$1)`,
      [owner],
    );
    const r = await db.query<{ v2_wallet_balance: string }>(
      `select public.v2_wallet_balance('SAR')`,
    );
    assert.equal(Number(r.rows[0].v2_wallet_balance), 15000);
  });

  it("refuses a withdrawal without approval", async () => {
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_wallet_movements(currency,kind,amount,created_by)
           values('SAR','withdrawal','2000',$1)`,
          [owner],
        ),
      /v2_wallet_withdrawal_approval/,
    );
  });

  it("refuses an overdraft", async () => {
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_wallet_movements(currency,kind,amount,approval_by,approval_permission,created_by)
           values('SAR','withdrawal','999999',$1,'wallet.withdraw.approve',$1)`,
          [owner],
        ),
      /الرصيد غير كافٍ للسحب/,
    );
  });

  it("applies an approved withdrawal", async () => {
    await db.query(
      `insert into public.v2_wallet_movements(currency,kind,amount,approval_by,approval_permission,created_by)
       values('SAR','withdrawal','2000',$1,'wallet.withdraw.approve',$1)`,
      [owner],
    );
    const r = await db.query<{ v2_wallet_balance: string }>(
      `select public.v2_wallet_balance('SAR')`,
    );
    assert.equal(Number(r.rows[0].v2_wallet_balance), 13000);
  });

  it("keeps the ledger append-only", async () => {
    await assert.rejects(
      () => db.query(`update public.v2_wallet_movements set amount='1' where currency='SAR'`),
      /غير قابلة للتعديل أو الحذف/,
    );
    await assert.rejects(
      () => db.query(`delete from public.v2_wallet_movements where currency='SAR'`),
      /غير قابلة للتعديل أو الحذف/,
    );
  });
});

describe("B14 — shared cost allocation uniqueness", () => {
  it("blocks a duplicate scope+allocation key", async () => {
    await db.query(
      `insert into public.v2_shared_cost_allocations(scope_key,allocation_key,amount,currency,created_by)
       values('order-1','line-a','500','SAR',$1)`,
      [owner],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_shared_cost_allocations(scope_key,allocation_key,amount,currency,created_by)
           values('order-1','line-a','500','SAR',$1)`,
          [owner],
        ),
      /duplicate key|unique/i,
    );
  });
});

describe("access control", () => {
  it("denies anon access to settlement tables", async () => {
    await db.exec("set role anon");
    await assert.rejects(() => db.query("select * from public.v2_wallet_movements"));
    await db.exec("reset role");
  });
});
