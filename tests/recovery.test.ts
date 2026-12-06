import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  decryptRecoveryBundle,
  encryptRecoveryBundle,
  validateSnapshot,
  type RecoverySnapshot,
} from "../src/lib/recovery-bundle";
import { signMediaTicket, verifyMediaTicket } from "../src/lib/media-tickets";
import { confirmedDocument } from "../src/lib/telegram-client";
import { totals, type AppData } from "../src/lib/domain";
import { createScheduledRecovery } from "../scripts/create-recovery-backup.mjs";
const key = "test-only-backup-password-32-characters";
const owner = "00000000-0000-4000-8000-000000000001",
  staff = "00000000-0000-4000-8000-000000000002",
  targetOwner = "00000000-0000-4000-8000-000000000003";
const path = `${owner}/00000000-0000-4000-8000-000000000099.jpg`;

test("signed media links bind a path/user/expiry without exposing Telegram tokens", () => {
  const ticket = signMediaTicket(path, owner, key, 1000);
  assert.deepEqual(verifyMediaTicket(ticket, key, 2000), {
    path,
    userId: owner,
  });
  assert.throws(() => verifyMediaTicket(ticket, key, 301001));
  assert.throws(() => verifyMediaTicket(`${ticket}tampered`, key, 2000));
  assert.throws(() => verifyMediaTicket(ticket, `${key}wrong`, 2000));
  assert.throws(() =>
    verifyMediaTicket(
      signMediaTicket("https://evil.test/image", owner, key, 1000),
      key,
      2000,
    ),
  );
});
test("new uploads never write to Supabase Storage and require a Telegram document reference", () => {
  const upload = readFileSync("src/app/api/upload/route.ts", "utf8");
  assert.doesNotMatch(upload, /\.storage|\.upload\(/);
  assert.match(upload, /confirmedDocument/);
  assert.throws(() => confirmedDocument({ message_id: 1 }));
  assert.throws(() =>
    confirmedDocument({
      message_id: 1,
      document: { file_id: "https://bad.test", file_unique_id: "u" },
    }),
  );
  assert.equal(
    confirmedDocument({
      message_id: 1,
      document: { file_id: "TEST_FILE_ID", file_unique_id: "unique" },
    }).message_id,
    1,
  );
});

async function setup(db: PGlite, id: string) {
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
  create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
  for (const name of [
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
  ])
    await db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
  await db.query("insert into auth.users values($1)", [id]);
  await db.query(
    "insert into profiles(id,name,username,role,permissions) values($1,'مالكة','owner','admin','{\"add\":true,\"payment\":true,\"delete\":true,\"profit\":true}')",
    [id],
  );
}
async function act(db: PGlite, id: string) {
  await db.exec(
    `reset role;set role authenticated;select set_config('request.jwt.claim.sub','${id}',false)`,
  );
}
async function command(db: PGlite, action: string, payload: unknown) {
  return db.query("select app_command($1,$2::jsonb)", [
    action,
    JSON.stringify(payload),
  ]);
}
async function counts(db: PGlite) {
  return (
    await db.query<{ n: number }>(
      "select (select count(*)::int from customers)+(select count(*)::int from orders)+(select count(*)::int from payments)+(select count(*)::int from activities) as n",
    )
  ).rows[0].n;
}

test("encrypted text-only snapshot restores into a different empty database atomically, retaining currencies, Telegram references and historical names", async () => {
  const source = new PGlite(),
    target = new PGlite();
  try {
    await setup(source, owner);
    await setup(target, targetOwner);
    await source.exec(
      `insert into auth.users values('${staff}');insert into profiles(id,name,username,role,permissions) values('${staff}','موظفة تاريخية','historical','staff','{"add":true,"payment":true,"delete":false,"profit":false}');`,
    );
    await source.query(
      "insert into integration_settings(id,encrypted_value) values('telegram','NEVER_EXPORT_ENCRYPTED_BOT_CREDENTIALS')",
    );
    await source.query(
      "insert into media_archive(path,caption,status,file_id,file_unique_id,bot_id,mime_type,storage_purged) values($1,'test','sent','TEST_FILE_ID','unique','123456789','image/jpeg',true)",
      [path],
    );
    const dept = (
      await source.query<{ id: string }>("select id from departments limit 1")
    ).rows[0].id;
    await act(source, owner);
    await command(source, "customer", {
      name: "عميل حقيقي للاختبار",
      phone: "967777123456",
      city: "عدن",
      tag: "trusted",
    });
    await source.exec("reset role");
    const customer = (
      await source.query<{ id: string }>("select id from customers limit 1")
    ).rows[0].id;
    await act(source, owner);
    for (const [currency, total] of [
      ["SAR", 100],
      ["USD", 20],
      ["YER", 10000],
    ] as const) {
      await command(source, "order", {
        customerId: customer,
        departmentId: dept,
        product: `منتج ${currency}`,
        items: [
          {
            name: `منتج ${currency}`,
            details: "ألماس 23",
            image: path,
            quantity: 1,
            unitPrice: total,
          },
        ],
        pricingMode: "per_item",
        itemImagesVersion: 1,
        quantity: 1,
        total,
        cost: total / 2,
        currency,
        status: "pending",
        paymentMethod: "deposit",
        initialPaid: total / 4,
        image: path,
      });
      await command(source, "expense", {
        title: `مصروف ${currency}`,
        amount: total / 10,
        currency,
      });
    }
    const trashCustomer = crypto.randomUUID(),
      trashOrder = crypto.randomUUID();
    await command(source, "customer", {
      id: trashCustomer,
      name: "عميل مخفي",
      phone: "967777222333",
      tag: "trusted",
    });
    await command(source, "order", {
      id: trashOrder,
      customerId: trashCustomer,
      departmentId: dept,
      product: "طلب مخفي",
      quantity: 1,
      total: 50,
      currency: "SAR",
      status: "pending",
      paymentMethod: "deposit",
      initialPaid: 10,
      image: path,
    });
    const trashPayment = (
      await source.query<{ data: AppData }>("select load_app()->'data' data")
    ).rows[0].data.payments.find((p) => p.orderId === trashOrder)!;
    await source.exec(
      `reset role;update profiles set permissions='{"workAdmin":true}' where id='${staff}';`,
    );
    await act(source, staff);
    for (const [kind, id] of [
      ["payment", trashPayment.id],
      ["order", trashOrder],
      ["customer", trashCustomer],
    ])
      await command(source, "trash", { kind, id });
    await source.exec("reset role");
    await source.exec(
      `update orders set created_by='${staff}';update payments set receipt=(select path from media_archive limit 1);`,
    );
    await source.exec("update media_archive set file_id=null");
    await assert.rejects(() =>
      source.query("select export_business_snapshot()"),
    );
    await source.exec("update media_archive set file_id='TEST_FILE_ID'");
    const snapshot = (
      await source.query<{ snapshot: RecoverySnapshot }>(
        "select export_business_snapshot() snapshot",
      )
    ).rows[0].snapshot;
    assert.ok(
      !JSON.stringify(snapshot).includes(
        "NEVER_EXPORT_ENCRYPTED_BOT_CREDENTIALS",
      ),
    );
    assert.equal(
      (
        await source.query<{ n: number }>(
          "select count(*)::int n from storage.objects",
        )
      ).rows[0].n,
      0,
    );
    const encrypted = encryptRecoveryBundle(snapshot, key);
    assert.notEqual(
      encrypted.toString(),
      encryptRecoveryBundle(snapshot, key).toString(),
    );
    assert.ok(!encrypted.toString().includes("عميل حقيقي"));
    const decoded = decryptRecoveryBundle(encrypted, key);
    assert.deepEqual(decoded, snapshot);
    assert.throws(() =>
      decryptRecoveryBundle(encrypted, "wrong-password-with-12-characters"),
    );
    const tampered = JSON.parse(encrypted.toString());
    tampered.data = "tampered";
    assert.throws(() =>
      decryptRecoveryBundle(Buffer.from(JSON.stringify(tampered)), key),
    );
    assert.throws(() => encryptRecoveryBundle(snapshot, "short"));
    const missingItemPhoto = structuredClone(snapshot);
    (missingItemPhoto.orders[0].items as { image: string }[])[0].image =
      `${owner}/${crypto.randomUUID()}.jpg`;
    assert.throws(() => validateSnapshot(missingItemPhoto), /صورة منتج/);
    await assert.rejects(() =>
      target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
        JSON.stringify(missingItemPhoto),
        targetOwner,
      ]),
    );
    assert.equal(await counts(target), 0);
    const missing = structuredClone(snapshot);
    missing.media = [];
    assert.throws(() => validateSnapshot(missing));
    await assert.rejects(() =>
      target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
        JSON.stringify(missing),
        targetOwner,
      ]),
    );
    assert.equal(
      await counts(target),
      0,
      "failed restore must roll back all inserted business rows",
    );
    const badPayment = structuredClone(snapshot);
    badPayment.payments[0].amount = 999999;
    await assert.rejects(() =>
      target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
        JSON.stringify(badPayment),
        targetOwner,
      ]),
    );
    assert.equal(await counts(target), 0);
    await assert.rejects(() =>
      target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
        JSON.stringify(decoded),
        staff,
      ]),
    );
    // Old v2 bundles have neither new column; actual restore must retain their totals.
    const legacy = structuredClone(decoded);
    for (const rows of [
      legacy.customers,
      legacy.orders,
      legacy.payments,
      legacy.expenses,
      legacy.activities,
    ])
      for (const row of rows) {
        delete row.deleted_at;
        delete row.deleted_by;
        delete row.is_recycle_audit;
      }
    for (const row of legacy.orders) {
      delete row.items;
      delete row.pricing_mode;
    }
    await target.exec("begin");
    await target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
      JSON.stringify(legacy),
      targetOwner,
    ]);
    const legacyRows = await target.query<{
      items: null;
      pricing_mode: string;
    }>("select items,pricing_mode from orders");
    assert.equal(legacyRows.rows.length, 4);
    assert.ok(
      legacyRows.rows.every(
        (row) => row.items === null && row.pricing_mode === "manual",
      ),
    );
    await target.exec("rollback");
    await target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
      JSON.stringify(decoded),
      targetOwner,
    ]);
    const after = await counts(target);
    await assert.rejects(() =>
      target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
        JSON.stringify(decoded),
        targetOwner,
      ]),
    );
    assert.equal(
      await counts(target),
      after,
      "restore never replaces an occupied database",
    );
    await act(source, owner);
    await act(target, targetOwner);
    const a = (
      await source.query<{ result: { data: AppData } }>(
        "select load_app() result",
      )
    ).rows[0].result.data;
    const b = (
      await target.query<{ result: { data: AppData } }>(
        "select load_app() result",
      )
    ).rows[0].result.data;
    for (const currency of ["SAR", "YER", "USD"] as const)
      assert.deepEqual(totals(b, currency), totals(a, currency));
    assert.deepEqual(
      b.orders.map((o) => [o.id, o.items, o.pricingMode]),
      a.orders.map((o) => [o.id, o.items, o.pricingMode]),
    );
    assert.equal(b.trash!.length, 3);
    assert.ok(b.trash!.every((row) => row.deletedBy === "موظفة تاريخية"));
    assert.deepEqual(
      b.trash!.map((r) => [r.id, r.kind, r.deletedAt]),
      a.trash!.map((r) => [r.id, r.kind, r.deletedAt]),
    );
    assert.ok(!b.orders.some((o) => o.id === trashOrder));
    await command(target, "restore", { kind: "customer", id: trashCustomer });
    await command(target, "restore", { kind: "order", id: trashOrder });
    await command(target, "restore", { kind: "payment", id: trashPayment.id });
    const restored = (
      await target.query<{ data: AppData }>("select load_app()->'data' data")
    ).rows[0].data;
    assert.equal(
      restored.payments.find((p) => p.id === trashPayment.id)?.amount,
      10,
    );
    const badTrash = structuredClone(snapshot);
    badTrash.orders[0].deleted_at = "not a date";
    assert.throws(() => validateSnapshot(badTrash));
    const invalidItems = structuredClone(snapshot);
    invalidItems.orders[0].total = 999;
    assert.throws(() => validateSnapshot(invalidItems));
    const oldSnapshot = structuredClone(snapshot);
    for (const order of oldSnapshot.orders) {
      delete order.items;
      delete order.pricing_mode;
    }
    assert.doesNotThrow(() => validateSnapshot(oldSnapshot));
    assert.ok(b.orders.every((row) => row.createdBy === "موظفة تاريخية"));
    assert.ok(b.orders.every((row) => row.image === path));
    assert.ok(b.payments.every((row) => row.receipt === path));
    assert.equal(b.profiles.length, 1);
    assert.equal(
      b.profiles[0].id,
      targetOwner,
      "existing target owner account is retained, not source credentials",
    );
    await assert.rejects(() =>
      target.query("select export_business_snapshot()"),
    );
    await assert.rejects(() =>
      target.query("select restore_business_snapshot($1::jsonb,$2::uuid)", [
        JSON.stringify(decoded),
        targetOwner,
      ]),
    );
  } finally {
    await source.close();
    await target.close();
  }
});

test("scheduled portable recovery only reports confirmed delivery and never leaks passwords", async () => {
  const env = {
    APP_URL: "https://sales.example.test",
    CRON_SECRET: key,
    BACKUP_ENCRYPTION_PASSWORD: key,
  };
  assert.deepEqual(
    await createScheduledRecovery({}, async () => {
      throw new Error("no calls");
    }),
    { skipped: true },
  );
  assert.deepEqual(
    await createScheduledRecovery(env, async (input, init) => {
      assert.equal(input, `${env.APP_URL}/api/cron/recovery-backup`);
      assert.equal(init?.redirect, "error");
      assert.equal(JSON.parse(String(init?.body)).password, key);
      return Response.json({ ok: true, delivered: true });
    }),
    { skipped: false },
  );
  await assert.rejects(
    () =>
      createScheduledRecovery(env, async () =>
        Response.json({ ok: true, delivered: false }),
      ),
    (error: Error) => !error.message.includes(key),
  );
});
