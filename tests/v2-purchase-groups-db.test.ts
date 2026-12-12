/**
 * P07 DB integration tests for migration 013_v2_purchase_groups.sql.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const customer1 = "00000000-0000-4000-8000-000000000011";
const customer2 = "00000000-0000-4000-8000-000000000012";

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
  "013_v2_purchase_groups.sql",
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
    assert.ok(existsSync(path), `missing ${m}`);
    await db.exec(readFileSync(path, "utf8"));
  }
  await db.exec(`insert into auth.users values('${owner}'),('${other}');
    insert into public.profiles(id,name,username,role,permissions)
      values('${owner}','مالك','owner','admin','{"add":true,"payment":true,"delete":true,"profit":true}'),
            ('${other}','موظف','staff','staff','{"add":true,"payment":true,"delete":false,"profit":false}');
    insert into public.customers(id,name,phone) values
      ('${customer1}','عميلة أولى','967700000001'),
      ('${customer2}','عميلة ثانية','967700000002');`);
});
after(async () => await db.close());

let seq = 0;
async function makeGroup(
  status: "unpaid" | "paid" | "exception-approved" | "partial",
  opts: { exceptionBy?: string | null; reason?: string } = {},
) {
  seq++;
  const r = await db.query<{ id: string }>(
    `insert into public.v2_purchase_groups(
       customer_id,payment_status,exception_by,exception_reason,exception_at,operation_key,created_by)
     values($1,$2,$3,$4,$5,$6,$7) returning id`,
    [
      customer1,
      status,
      opts.exceptionBy ?? null,
      opts.reason ?? null,
      status === "exception-approved" ? new Date().toISOString() : null,
      `op-${seq}`,
      owner,
    ],
  );
  return r.rows[0].id;
}

describe("migration 013 applies cleanly", () => {
  it("creates the three procurement tables", async () => {
    const r = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema='public' and table_name like 'v2_purchase%' or table_name='v2_reservations'
       order by table_name`,
    );
    assert.deepEqual(
      r.rows.map((x) => x.table_name),
      ["v2_purchase_allocations", "v2_purchase_groups", "v2_reservations"],
    );
  });
});

describe("B10 — DB refuses purchase before payment or exception", () => {
  it("blocks an unpaid group", async () => {
    const g = await makeGroup("unpaid");
    await assert.rejects(
      () => db.query(`select public.v2_assert_purchase_allowed($1,$2)`, [g, owner]),
      /لا يمكن الشراء قبل اكتمال الدفع/,
    );
  });

  it("blocks a partial-payment group", async () => {
    const g = await makeGroup("partial");
    await assert.rejects(
      () => db.query(`select public.v2_assert_purchase_allowed($1,$2)`, [g, owner]),
    );
  });

  it("allows a paid group", async () => {
    const g = await makeGroup("paid");
    const r = await db.query<{ v2_assert_purchase_allowed: boolean }>(
      `select public.v2_assert_purchase_allowed($1,$2)`,
      [g, other],
    );
    assert.equal(r.rows[0].v2_assert_purchase_allowed, true);
  });

  it("allows an exception approved by the same actor", async () => {
    const g = await makeGroup("exception-approved", {
      exceptionBy: owner,
      reason: "عميل موثوق معتمد للشراء قبل التحصيل",
    });
    const r = await db.query<{ v2_assert_purchase_allowed: boolean }>(
      `select public.v2_assert_purchase_allowed($1,$2)`,
      [g, owner],
    );
    assert.equal(r.rows[0].v2_assert_purchase_allowed, true);
  });

  it("refuses an exception when a different actor purchases", async () => {
    const g = await makeGroup("exception-approved", {
      exceptionBy: owner,
      reason: "عميل موثوق معتمد للشراء قبل التحصيل",
    });
    await assert.rejects(
      () => db.query(`select public.v2_assert_purchase_allowed($1,$2)`, [g, other]),
      /يعتمده صاحب الصلاحية نفسه/,
    );
  });

  it("rejects an exception without a documented reason", async () => {
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_purchase_groups(customer_id,payment_status,exception_by,exception_at,operation_key,created_by)
           values($1,'exception-approved',$2,now(),'op-bad',$2)`,
          [customer1, owner],
        ),
      /v2_group_exception_shape/,
    );
  });
});

async function makeReservation(groupId: string, qty: number, customer = customer1) {
  const r = await db.query<{ id: string }>(
    `insert into public.v2_reservations(group_id,customer_id,sku,reserved_quantity)
     values($1,$2,'SKU-1',$3) returning id`,
    [groupId, customer, qty],
  );
  return r.rows[0].id;
}

describe("B11 — ownership and quantity invariants", () => {
  it("rejects a reservation whose customer differs from the group", async () => {
    const g = await makeGroup("paid");
    await assert.rejects(
      () => makeReservation(g, 2, customer2),
      /v2_reservation_owner/,
    );
  });

  it("accepts a matching-ownership reservation", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 5);
    assert.ok(id);
  });

  it("rejects reserved quantity above the cap", async () => {
    const g = await makeGroup("paid");
    await assert.rejects(() => makeReservation(g, 10001));
  });
});

describe("B11 — optimistic concurrency and no double purchase", () => {
  it("rejects a stale-revision update", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 5);
    await assert.rejects(
      () => db.query(`select public.v2_update_reservation($1,$2,$3)`, [id, 99, 3]),
      /تعديل حجز قديم/,
    );
  });

  it("applies a valid revision update and bumps revision", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 5);
    const r = await db.query<{ reserved_quantity: number; revision: number }>(
      `select * from public.v2_update_reservation($1,$2,$3)`,
      [id, 1, 3],
    );
    assert.equal(r.rows[0].reserved_quantity, 3);
    assert.equal(r.rows[0].revision, 2);
  });

  it("purchases quantity once and closes the reservation", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 2);
    const r = await db.query<{ state: string; purchased_quantity: number }>(
      `select * from public.v2_purchase_reservation($1,$2,$3)`,
      [id, 2, 1],
    );
    assert.equal(r.rows[0].state, "purchased");
    assert.equal(r.rows[0].purchased_quantity, 2);
  });

  it("refuses a second purchase past the reserved quantity", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 2);
    await db.query(`select public.v2_purchase_reservation($1,$2,$3)`, [id, 2, 1]);
    await assert.rejects(
      () => db.query(`select public.v2_purchase_reservation($1,$2,$3)`, [id, 1, 2]),
      /شراء مرفوض/,
    );
  });

  it("refuses a purchase exceeding the reserved amount", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 2);
    await assert.rejects(
      () => db.query(`select public.v2_purchase_reservation($1,$2,$3)`, [id, 3, 1]),
      /شراء مرفوض/,
    );
  });
});

describe("B11 — allocation ledger guards", () => {
  it("blocks allocation beyond the reserved quantity", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 5);
    await db.query(
      `insert into public.v2_purchase_allocations(reservation_id,allocation_key,quantity,created_by)
       values($1,'k1',4,$2)`,
      [id, owner],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_purchase_allocations(reservation_id,allocation_key,quantity,created_by)
           values($1,'k2',4,$2)`,
          [id, owner],
        ),
      /التخصيص يتجاوز الكمية المحجوزة/,
    );
  });

  it("blocks a duplicate allocation key per reservation", async () => {
    const g = await makeGroup("paid");
    const id = await makeReservation(g, 10);
    await db.query(
      `insert into public.v2_purchase_allocations(reservation_id,allocation_key,quantity,created_by)
       values($1,'dup',1,$2)`,
      [id, owner],
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_purchase_allocations(reservation_id,allocation_key,quantity,created_by)
           values($1,'dup',1,$2)`,
          [id, owner],
        ),
      /duplicate key|unique/i,
    );
  });
});

describe("access control", () => {
  it("denies anon access to procurement tables", async () => {
    await db.exec("set role anon");
    await assert.rejects(() => db.query("select * from public.v2_purchase_groups"));
    await db.exec("reset role");
  });

  it("grants purchase guard to service_role only", async () => {
    const a = await db.query<{ can: boolean }>(
      `select has_function_privilege('authenticated','public.v2_assert_purchase_allowed(uuid,uuid)','execute') can`,
    );
    const s = await db.query<{ can: boolean }>(
      `select has_function_privilege('service_role','public.v2_assert_purchase_allowed(uuid,uuid)','execute') can`,
    );
    assert.equal(a.rows[0].can, false);
    assert.equal(s.rows[0].can, true);
  });
});
