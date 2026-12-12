/**
 * P06 DB integration tests for migration 012_v2_invoice_transfer.sql.
 * Runs the real migration on PGlite against the full prior schema chain.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

const MIGRATIONS = [
  "001_asoom.sql",
  "002_telegram_settings.sql",
  "003_telegram_media_recovery.sql",
  "004_team_admin_access.sql",
  "005_work_access_and_email_onboarding.sql",
  "006_remove_staff_safely.sql",
  "007_email_settings.sql",
  "008_order_items_and_initial_receipt.sql",
  "009_recycle_bin.sql",
  "010_per_product_images.sql",
  "011_reuse_deleted_staff_usernames.sql",
  "012_v2_invoice_transfer.sql",
];

before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
  for (const m of MIGRATIONS) {
    const path = `supabase/migrations/${m}`;
    assert.ok(existsSync(path), `missing migration ${m}`);
    await db.exec(readFileSync(path, "utf8"));
  }
  await db.exec(`insert into auth.users values('${owner}'),('${other}');
    insert into public.profiles(id,name,username,role,permissions)
      values('${owner}','مالك','owner','admin','{"add":true,"payment":true,"delete":true,"profit":true}'),
            ('${other}','موظف','staff','staff','{"add":true,"payment":true,"delete":false,"profit":false}');`);
});
after(async () => await db.close());

async function makeApprovedInvoice(net = "10000", currency = "SAR") {
  const inv = await db.query<{ id: string }>(
    `insert into public.v2_invoices(currency,state,net_total,gross_total,discount_total,approved_snapshot,approved_at,approved_by,created_by)
     values($1,'approved',$2,$2,'0','{}'::jsonb,now(),$3,$3) returning id`,
    [currency, net, owner],
  );
  return inv.rows[0].id;
}

describe("migration 012 applies cleanly", () => {
  it("creates the five V2 tables", async () => {
    const r = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema='public' and table_name like 'v2_%' order by table_name`,
    );
    assert.deepEqual(
      r.rows.map((x) => x.table_name),
      [
        "v2_financial_audit",
        "v2_invoice_lines",
        "v2_invoices",
        "v2_receipts",
        "v2_transfers",
      ],
    );
  });

  it("enables RLS on all V2 tables", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class
       where relname like 'v2_%' and relkind='r' order by relname`,
    );
    assert.ok(r.rows.every((x) => x.relrowsecurity === true));
  });
});

describe("zero-value invoices require a documented reason", () => {
  it("rejects a zero invoice without reason", async () => {
    await assert.rejects(() =>
      db.query(
        `insert into public.v2_invoices(currency,state,net_total,gross_total,discount_total,approved_snapshot,approved_at,approved_by,created_by)
         values('SAR','approved','0','0','0','{}'::jsonb,now(),$1,$1)`,
        [owner],
      ),
    );
  });

  it("accepts a zero invoice with reason and authorizer", async () => {
    const r = await db.query<{ id: string }>(
      `insert into public.v2_invoices(currency,state,net_total,gross_total,discount_total,approved_snapshot,approved_at,approved_by,created_by,zero_value_reason,zero_value_authorized_by)
       values('SAR','approved','0','0','0','{}'::jsonb,now(),$1,$1,'هدية ترويجية معتمدة',$1) returning id`,
      [owner],
    );
    assert.ok(r.rows[0].id);
  });
});

describe("approved invoice is immutable", () => {
  it("blocks changing an approved invoice total", async () => {
    const id = await makeApprovedInvoice();
    await assert.rejects(
      () => db.query(`update public.v2_invoices set net_total='1' where id=$1`, [id]),
      /لا يمكن تعديل فاتورة معتمدة/,
    );
  });

  it("allows the void transition", async () => {
    const id = await makeApprovedInvoice();
    await assert.doesNotReject(() =>
      db.query(`update public.v2_invoices set state='void' where id=$1`, [id]),
    );
  });

  it("locks invoice lines once approved", async () => {
    const id = await makeApprovedInvoice();
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_invoice_lines(invoice_id,line_key,fee_class,quantity,gross,net,position)
           values($1,'l1','product',1,'100','100',1)`,
          [id],
        ),
      /بنود الفاتورة المعتمدة مقفلة/,
    );
  });
});

describe("transfer reference uniqueness per provider+account", () => {
  it("blocks a duplicate reference in the same provider+account", async () => {
    const inv = await makeApprovedInvoice();
    await db.query(
      `insert into public.v2_transfers(invoice_id,provider_id,account_id,reference,amount,currency,submitted_by)
       values($1,'p1','acc1','REF-1','5000','SAR',$2)`,
      [inv, owner],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_transfers(invoice_id,provider_id,account_id,reference,amount,currency,submitted_by)
           values($1,'p1','acc1','REF-1','9000','SAR',$2)`,
          [inv, owner],
        ),
      /duplicate key|unique/i,
    );
  });

  it("allows the same reference under a different account", async () => {
    const inv = await makeApprovedInvoice();
    await assert.doesNotReject(() =>
      db.query(
        `insert into public.v2_transfers(invoice_id,provider_id,account_id,reference,amount,currency,submitted_by)
         values($1,'p9','accX','REF-SHARED','5000','SAR',$2)`,
        [inv, owner],
      ),
    );
  });
});

describe("atomic idempotent receipt approval", () => {
  async function seedTransfer(amount = "8000", net = "10000", currency = "SAR") {
    const inv = await makeApprovedInvoice(net, currency);
    const t = await db.query<{ id: string }>(
      `insert into public.v2_transfers(invoice_id,provider_id,account_id,reference,amount,currency,submitted_by)
       values($1,'prov','acct',$2,$3,$4,$5) returning id`,
      [inv, `REF-${Math.random().toString(36).slice(2)}`, amount, currency, owner],
    );
    return { inv, transfer: t.rows[0].id };
  }

  it("approves a transfer, creates a receipt and audits it", async () => {
    const { inv, transfer } = await seedTransfer();
    const r = await db.query<{ id: string; amount: string; excess_liability: string }>(
      `select * from public.v2_approve_transfer($1,$2,$3)`,
      [transfer, owner, "idem-key-0001"],
    );
    assert.equal(r.rows[0].amount, "8000");
    assert.equal(r.rows[0].excess_liability, "0");
    const st = await db.query<{ state: string }>(
      `select state from public.v2_transfers where id=$1`,
      [transfer],
    );
    assert.equal(st.rows[0].state, "approved");
    const audit = await db.query(`select * from public.v2_financial_audit where target_id=$1`, [transfer]);
    assert.equal(audit.rows.length, 1);
    void inv;
  });

  it("records excess above invoice net as customer liability", async () => {
    const { transfer } = await seedTransfer("12000", "10000");
    const r = await db.query<{ excess_liability: string }>(
      `select * from public.v2_approve_transfer($1,$2,$3)`,
      [transfer, owner, "idem-key-excess"],
    );
    assert.equal(r.rows[0].excess_liability, "2000");
  });

  it("is idempotent: same key returns the same receipt without a second one", async () => {
    const { transfer } = await seedTransfer();
    const a = await db.query<{ id: string }>(
      `select * from public.v2_approve_transfer($1,$2,$3)`,
      [transfer, owner, "idem-key-dup"],
    );
    const b = await db.query<{ id: string }>(
      `select * from public.v2_approve_transfer($1,$2,$3)`,
      [transfer, owner, "idem-key-dup"],
    );
    assert.equal(a.rows[0].id, b.rows[0].id);
    const count = await db.query<{ c: string }>(
      `select count(*)::text c from public.v2_receipts where transfer_id=$1`,
      [transfer],
    );
    assert.equal(count.rows[0].c, "1");
  });

  it("one transfer cannot produce two receipts under different keys", async () => {
    const { transfer } = await seedTransfer();
    await db.query(`select * from public.v2_approve_transfer($1,$2,$3)`, [
      transfer,
      owner,
      "idem-key-a",
    ]);
    await assert.rejects(
      () =>
        db.query(`select * from public.v2_approve_transfer($1,$2,$3)`, [
          transfer,
          owner,
          "idem-key-b",
        ]),
      /لا يمكن اعتماد حوالة|duplicate key/i,
    );
  });

  it("refuses to approve when currency differs from invoice", async () => {
    const { transfer } = await seedTransfer("8000", "10000", "USD");
    // invoice is USD but make a SAR transfer instead
    const invSar = await makeApprovedInvoice("10000", "SAR");
    const t = await db.query<{ id: string }>(
      `insert into public.v2_transfers(invoice_id,provider_id,account_id,reference,amount,currency,submitted_by)
       values($1,'pz','accz','REF-CUR','8000','USD',$2) returning id`,
      [invSar, owner],
    );
    await assert.rejects(
      () =>
        db.query(`select * from public.v2_approve_transfer($1,$2,$3)`, [
          t.rows[0].id,
          owner,
          "idem-cur-x",
        ]),
      /عملة الحوالة لا تطابق عملة الفاتورة/,
    );
    void transfer;
  });
});

describe("financial audit is append-only", () => {
  it("blocks update and delete on the audit log", async () => {
    const r = await db.query<{ seq: string }>(
      `insert into public.v2_financial_audit(actor,action,target_type,target_id)
       values($1,'invoice.approve','v2_invoices',gen_random_uuid()) returning seq`,
      [owner],
    );
    await assert.rejects(
      () => db.query(`update public.v2_financial_audit set action='x' where seq=$1`, [r.rows[0].seq]),
      /سجل التدقيق المالي غير قابل للتعديل أو الحذف/,
    );
    await assert.rejects(
      () => db.query(`delete from public.v2_financial_audit where seq=$1`, [r.rows[0].seq]),
      /سجل التدقيق المالي غير قابل للتعديل أو الحذف/,
    );
  });
});

describe("access control", () => {
  it("denies anon access to V2 tables", async () => {
    await db.exec("set role anon");
    await assert.rejects(() => db.query("select * from public.v2_invoices"));
    await db.exec("reset role");
  });

  it("does not grant the approval function to authenticated", async () => {
    const r = await db.query<{ can: boolean }>(
      `select has_function_privilege('authenticated','public.v2_approve_transfer(uuid,uuid,text)','execute') can`,
    );
    assert.equal(r.rows[0].can, false);
  });

  it("grants the approval function to service_role only", async () => {
    const r = await db.query<{ can: boolean }>(
      `select has_function_privilege('service_role','public.v2_approve_transfer(uuid,uuid,text)','execute') can`,
    );
    assert.equal(r.rows[0].can, true);
  });
});
