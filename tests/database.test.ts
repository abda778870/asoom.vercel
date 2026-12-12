import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { totals } from "../src/lib/domain";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const admin = "00000000-0000-4000-8000-000000000001",
  staff = "00000000-0000-4000-8000-000000000002";
const customer = "00000000-0000-4000-8000-000000000003",
  order = "00000000-0000-4000-8000-000000000004";
let department = "";
async function act(user: string) {
  await db.exec(
    `reset role;set role authenticated;select set_config('request.jwt.claim.sub','${user}',false);`,
  );
}
async function command(action: string, payload: unknown) {
  return db.query("select public.app_command($1,$2::jsonb) result", [
    action,
    JSON.stringify(payload),
  ]);
}
before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
 create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
  await db.exec(readFileSync("supabase/migrations/001_asoom.sql", "utf8"));
  await db.exec(
    readFileSync("supabase/migrations/002_telegram_settings.sql", "utf8"),
  );
  await db.exec(
    readFileSync("supabase/migrations/003_telegram_media_recovery.sql", "utf8"),
  );
  await db.exec(
    readFileSync("supabase/migrations/004_team_admin_access.sql", "utf8"),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/005_work_access_and_email_onboarding.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync("supabase/migrations/006_remove_staff_safely.sql", "utf8"),
  );
  await db.exec(
    readFileSync("supabase/migrations/007_email_settings.sql", "utf8"),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/008_order_items_and_initial_receipt.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync("supabase/migrations/009_recycle_bin.sql", "utf8"),
  );
  await db.exec(
    readFileSync("supabase/migrations/010_per_product_images.sql", "utf8"),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/011_reuse_deleted_staff_usernames.sql",
      "utf8",
    ),
  );
  await db.exec(`insert into auth.users values('${admin}'),('${staff}');
 insert into public.profiles(id,name,username,role,permissions) values('${admin}','أسوم','asoom','admin','{"add":true,"payment":true,"delete":true,"profit":true}'),('${staff}','نور','nour','staff','{"add":true,"payment":true,"delete":false,"profit":false}');
 insert into public.customers(id,name,phone) values('${customer}','عميلة اختبار','967777123456');`);
  const d = await db.query<{ id: string }>(
    "select id from public.departments where kind='fashion'",
  );
  department = d.rows[0].id;
});
after(async () => await db.close());
test("migration compiles; anonymous cannot load app or read tables", async () => {
  await db.exec("set role anon");
  await assert.rejects(() => db.query("select public.load_app()"));
  await assert.rejects(() => db.query("select * from public.orders"));
});
test("admin creates order and initial payment in one database transaction", async () => {
  await act(admin);
  await command("order", {
    id: order,
    customerId: customer,
    departmentId: department,
    product: "منتج اختبار",
    details: "M",
    batch: "SH-1",
    quantity: 1,
    total: 100,
    cost: 65,
    currency: "SAR",
    status: "pending",
    paymentMethod: "deposit",
    initialPaid: 50,
  });
  const r = await db.query<{
    result: {
      data: {
        orders: { total: number; cost: number }[];
        payments: { amount: number }[];
      };
    };
  }>("select public.load_app() result");
  assert.equal(r.rows[0].result.data.orders[0].total, 100);
  assert.equal(r.rows[0].result.data.payments[0].amount, 50);
  assert.equal(r.rows[0].result.data.orders[0].cost, 65);
});
test("database rejects overpayment and rolls back; settlement prevents further payment", async () => {
  await act(admin);
  await assert.rejects(() =>
    command("payment", { orderId: order, amount: 51 }),
  );
  await command("payment", { orderId: order, amount: 50 });
  await assert.rejects(() =>
    command("payment", { orderId: order, amount: 0.01 }),
  );
  const r = await db.query<{
    result: { data: { payments: { amount: number }[] } };
  }>("select load_app() result");
  assert.equal(
    r.rows[0].result.data.payments.reduce((s, p) => s + p.amount, 0),
    100,
  );
});
test("editing cannot change a paid order currency or reduce total below collected amount", async () => {
  await act(admin);
  const edit = {
    id: order,
    product: "منتج معدّل",
    details: "تفاصيل",
    batch: "SH-1",
    quantity: 1,
    total: 100,
    cost: 65,
    currency: "SAR",
  };
  await assert.rejects(() => command("editOrder", { ...edit, total: 99 }));
  await assert.rejects(() =>
    command("editOrder", { ...edit, currency: "USD" }),
  );
  await command("editOrder", edit);
});
test("image cleanup is queued transactionally only after full settlement and confirmed archival", async () => {
  const image = `${admin}/00000000-0000-4000-8000-000000000099.jpg`;
  const other = "00000000-0000-4000-8000-000000000005";
  await db.exec("reset role");
  await db.query(
    "insert into media_archive(path,caption,status,file_id,bot_id,storage_purged) values($1,'test','sent','TEST_FILE_ID','123456789',true)",
    [image],
  );
  await act(admin);
  await command("order", {
    id: other,
    customerId: customer,
    departmentId: department,
    product: "صورة اختبار",
    details: "",
    batch: "",
    quantity: 1,
    total: 50,
    cost: 20,
    currency: "SAR",
    status: "pending",
    paymentMethod: "deposit",
    initialPaid: 25,
    image,
  });
  await assert.rejects(() => command("deleteImage", { id: other }));
  await command("payment", { orderId: other, amount: 25 });
  await db.exec("reset role");
  await db.query("update media_archive set status='pending' where path=$1", [
    image,
  ]);
  await act(admin);
  await assert.rejects(() => command("deleteImage", { id: other }));
  await db.exec("reset role");
  await db.query("update media_archive set status='sent' where path=$1", [
    image,
  ]);
  await act(admin);
  await command("deleteImage", { id: other });
  await db.exec("reset role");
  const rows = await db.query<{ path: string }>("select path from media_gc");
  assert.ok(rows.rows.some((r) => r.path === image));
  const original = await db.query<{ image: string | null }>(
    "select image from orders where id=$1",
    [other],
  );
  assert.equal(original.rows[0].image, null);
  await act(admin);
  await command("deleteOrder", { id: other });
});
test("staff cannot see costs, directly select cost column, delete, or grant themselves profit access", async () => {
  await act(staff);
  const r = await db.query<{
    result: { data: { orders: { cost: number | null }[] } };
  }>("select load_app() result");
  assert.equal(r.rows[0].result.data.orders[0].cost, null);
  await assert.rejects(() => db.query("select cost from public.orders"));
  await assert.rejects(() => command("deleteOrder", { id: order }));
  await assert.rejects(() =>
    command("staff", {
      id: staff,
      permissions: { profit: true },
      active: true,
    }),
  );
  await assert.rejects(() =>
    command("expense", { title: "test", amount: 10, currency: "SAR" }),
  );
});
test("forged attachment URL rejected and inactive accounts cannot read/write", async () => {
  await act(staff);
  await assert.rejects(() =>
    command("payment", {
      orderId: order,
      amount: 1,
      receipt: "https://evil.example/image.jpg",
    }),
  );
  await act(admin);
  await command("staff", {
    id: staff,
    permissions: { add: true, payment: true, delete: false, profit: false },
    active: false,
  });
  await act(staff);
  await assert.rejects(() => db.query("select load_app()"));
  await assert.rejects(() =>
    command("customer", {
      name: "test",
      phone: "967777123456",
      city: "",
      tag: "trusted",
    }),
  );
});
test("FK protects departments and an invalid operation leaves no activity", async () => {
  await act(admin);
  await assert.rejects(() => command("deleteDepartment", { id: department }));
  await assert.rejects(() =>
    command("order", {
      customerId: customer,
      departmentId: department,
      product: "bad",
      quantity: 0,
      total: -1,
      currency: "SAR",
      status: "pending",
      paymentMethod: "delivery",
      initialPaid: 0,
    }),
  );
  const r = await db.query<{ result: { data: { orders: unknown[] } } }>(
    "select load_app() result",
  );
  assert.equal(r.rows[0].result.data.orders.length, 1);
});
test("distributed login limiter denies attempts past configured limit", async () => {
  await db.exec("reset role");
  const first = await db.query<{ ok: boolean }>(
    "select check_rate_limit('test',1,900) ok",
  );
  const second = await db.query<{ ok: boolean }>(
    "select check_rate_limit('test',1,900) ok",
  );
  assert.equal(first.rows[0].ok, true);
  assert.equal(second.rows[0].ok, false);
});

test("bot settings are service-only even for authenticated admins and never included in load_app", async () => {
  await db.exec(
    "reset role; insert into public.integration_settings(id,encrypted_value) values('telegram','encrypted-test-not-a-real-secret')",
  );
  await db.exec(
    "insert into integration_settings(id,encrypted_value) values('smtp','private-smtp-ciphertext')",
  );
  await db.exec("update public.profiles set active=true");
  for (const user of [admin, staff]) {
    await act(user);
    await assert.rejects(() =>
      db.query("select * from public.integration_settings"),
    );
    await assert.rejects(() => db.query("select email_settings_ready()"));
    await assert.rejects(() =>
      db.query(
        "update public.integration_settings set encrypted_value='changed'",
      ),
    );
    const result = await db.query("select public.load_app() as app");
    assert.ok(!JSON.stringify(result.rows).includes("private-smtp-ciphertext"));
    assert.ok(
      !JSON.stringify(result.rows).includes("encrypted-test-not-a-real-secret"),
    );
  }
  await db.exec("reset role;set role anon");
  await assert.rejects(() =>
    db.query("select * from public.integration_settings"),
  );
});

test("admin delegation grants actual admin rights, denies staff/self/inactive changes, and preserves accounts", async () => {
  await db.exec("reset role;update profiles set active=true");
  await act(staff);
  await assert.rejects(() =>
    db.query("select set_team_role($1,'admin')", [staff]),
  );
  await act(admin);
  await assert.rejects(() =>
    db.query("select set_team_role($1,'staff')", [admin]),
  );
  await assert.rejects(() =>
    db.query("select set_team_role($1,'owner')", [staff]),
  );
  await db.query("select set_team_role($1,'admin')", [staff]);
  await act(staff);
  const delegated = (
    await db.query<{ p: { role: string; permissions: { profit: boolean } } }>(
      "select my_profile() p",
    )
  ).rows[0].p;
  assert.equal(delegated.role, "admin");
  assert.equal(delegated.permissions.profit, true);
  // A delegated admin can use admin-only RPC operations, not just see extra UI.
  await command("expense", {
    title: "مصروف أدمن مفوض",
    amount: 1,
    currency: "SAR",
  });
  await act(admin);
  await db.query("select set_team_role($1,'staff')", [staff]);
  await db.exec(
    `reset role;update profiles set active=false where id='${staff}'`,
  );
  await act(admin);
  await assert.rejects(() =>
    db.query("select set_team_role($1,'admin')", [staff]),
  );
  await db.exec("reset role;set role anon");
  await assert.rejects(() =>
    db.query("select set_team_role($1,'admin')", [staff]),
  );
  await db.exec("reset role");
  assert.equal((await db.query("select id from profiles")).rows.length, 2);
});

test("audit failure rolls back delegated role change atomically", async () => {
  await db.exec(
    `reset role;update profiles set active=true;create function reject_role_audit() returns trigger language plpgsql as $$begin raise exception 'test audit failure';end$$;create trigger role_audit_failure before insert on activities for each row execute function reject_role_audit();`,
  );
  try {
    await act(admin);
    await assert.rejects(() =>
      db.query("select set_team_role($1,'admin')", [staff]),
    );
    await db.exec("reset role");
    assert.equal(
      (
        await db.query<{ role: string }>(
          "select role from profiles where id=$1",
          [staff],
        )
      ).rows[0].role,
      "staff",
    );
  } finally {
    await db.exec(
      "reset role;drop trigger role_audit_failure on activities;drop function reject_role_audit()",
    );
  }
});

test("full work staff can manage business, but cannot manage staff, roles, backups or integrations", async () => {
  await db.exec(
    `reset role;update profiles set role='staff',active=true,permissions='{"workAdmin":true,"add":false,"payment":false,"delete":false,"profit":false}' where id='${staff}'`,
  );
  await act(staff);
  const d = await command("department", {
    name: "قسم صلاحيات العمل",
    kind: "other",
  });
  assert.ok(d.rows.length);
  const loaded = await db.query<{
    result: {
      data: {
        departments: { id: string; name: string }[];
        profiles: { id: string }[];
      };
    };
  }>("select load_app() result");
  assert.deepEqual(
    loaded.rows[0].result.data.profiles.map((p) => p.id),
    [staff],
  );
  const dept = loaded.rows[0].result.data.departments.find(
    (d) => d.name === "قسم صلاحيات العمل",
  )!.id;
  const id = "00000000-0000-4000-8000-000000000099";
  await command("order", {
    id,
    customerId: customer,
    departmentId: dept,
    product: "عمل",
    quantity: 1,
    total: 20,
    cost: 8,
    currency: "YER",
    status: "pending",
    paymentMethod: "deposit",
    initialPaid: 0,
  });
  await command("payment", { orderId: id, amount: 20 });
  await command("expense", {
    title: "مصروف العمل",
    amount: 3,
    currency: "YER",
  });
  const work = await db.query<{
    result: {
      data: {
        orders: { id: string; cost: number }[];
        expenses: { title: string }[];
      };
    };
  }>("select load_app() result");
  assert.equal(
    work.rows[0].result.data.orders.find((o) => o.id === id)!.cost,
    8,
  );
  assert.ok(
    work.rows[0].result.data.expenses.some((e) => e.title === "مصروف العمل"),
  );
  await assert.rejects(() =>
    command("staff", {
      id: staff,
      active: true,
      permissions: { workAdmin: true },
    }),
  );
  await assert.rejects(() =>
    db.query("select set_team_role($1,'admin')", [admin]),
  );
  await assert.rejects(() => db.query("select export_recovery()"));
  await assert.rejects(() => db.query("select * from integration_settings"));
  await command("deleteOrder", { id });
  await assert.rejects(() => command("deleteDepartment", { id: dept }));
  await act(admin);
  await command("purge", { kind: "order", id, confirmation: "حذف نهائي" });
  await act(staff);
  await command("deleteDepartment", { id: dept });
  await db.exec(
    `reset role;update profiles set permissions='{"workAdmin":false,"add":false,"payment":false,"delete":false,"profit":false}' where id='${staff}'`,
  );
  await act(staff);
  await assert.rejects(() =>
    command("expense", { title: "مرفوض", amount: 1, currency: "SAR" }),
  );
  await assert.rejects(() =>
    command("department", { name: "مرفوض", kind: "other" }),
  );
  const revoked = await db.query<{
    result: {
      data: { orders: { cost: number | null }[]; expenses: unknown[] };
    };
  }>("select load_app() result");
  assert.ok(revoked.rows[0].result.data.orders.every((o) => o.cost === null));
  assert.deepEqual(revoked.rows[0].result.data.expenses, []);
});

test("email onboarding is service-only, identity-bound, expiring, attempt-limited and single-use", async () => {
  await db.exec(
    `reset role;alter table auth.users add column email text;update auth.users set email='nour@staff.asoom.internal' where id='${staff}';update auth.users set email='owner@example.test' where id='${admin}';`,
  );
  const challenge = "10000000-0000-4000-8000-000000000001",
    other = "10000000-0000-4000-8000-000000000002";
  const digest = "a".repeat(64),
    wrong = "b".repeat(64);
  async function start(uid = staff, id = challenge) {
    return db.query(
      "select start_email_onboarding($1,$2,'verified@example.test',$3)",
      [uid, id, digest],
    );
  }
  async function consume(uid = staff, id = challenge, hash = digest) {
    return (
      await db.query<{ email: string | null }>(
        "select consume_email_onboarding($1,$2,$3) email",
        [uid, id, hash],
      )
    ).rows[0].email;
  }
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`reset role;set role ${role}`);
    await assert.rejects(() =>
      db.query("select * from email_onboarding_challenges"),
    );
    await assert.rejects(() => start());
    await assert.rejects(() => consume());
  }
  await db.exec("reset role;set role service_role");
  await assert.rejects(() => start(admin));
  await start();
  await assert.rejects(() => start(staff, other)); // DB cooldown, regardless of browser or source IP
  assert.equal(
    (
      await db.query<{ email: string | null }>(
        "select consume_email_onboarding($1,$2,null) email",
        [staff, challenge],
      )
    ).rows[0].email,
    null,
  );
  assert.equal(await consume(admin), null);
  assert.equal(await consume(staff, other), null);
  for (let i = 0; i < 5; i++)
    assert.equal(await consume(staff, challenge, wrong), null);
  assert.equal(await consume(), null); // even a correct code is denied after 5 attempts
  await db.exec(
    "reset role;update email_onboarding_challenges set expires_at=now()-interval '1 second';set role service_role",
  );
  assert.equal(await consume(), null);
  await start(staff, other);
  assert.equal(await consume(staff, other), "verified@example.test");
  assert.equal(await consume(staff, other), null);
  // A consumed challenge cannot be replaced while Auth is being updated (concurrent email overwrite).
  await assert.rejects(() => start());
  await db.exec(
    "reset role;delete from email_onboarding_challenges;update auth.users set email='verified@example.test';set role service_role",
  );
  await assert.rejects(() => start()); // never bypass normal secure change for real-email users
});

test("staff removal is admin-only, atomic, preserves attribution and denies archived accounts even with old sessions", async () => {
  const victim = "00000000-0000-4000-8000-000000000088",
    sale = "00000000-0000-4000-8000-000000000089";
  await db.exec(
    `reset role;insert into auth.users(id,email) values('${victim}','removed@staff.asoom.internal');insert into profiles(id,name,username,permissions) values('${victim}','موظفة محفوظة','removed','{"workAdmin":true}');`,
  );
  await act(victim);
  await command("order", {
    id: sale,
    customerId: customer,
    departmentId: department,
    product: "طلب محفوظ",
    quantity: 1,
    total: 10,
    cost: 4,
    currency: "SAR",
    status: "pending",
    paymentMethod: "deposit",
    initialPaid: 5,
  });
  await command("expense", {
    title: "مصروف محفوظ",
    amount: 2,
    currency: "SAR",
  });
  await assert.rejects(() => db.query("select delete_staff($1)", [staff])); // full work is not system admin
  await db.exec("reset role;set role anon");
  await assert.rejects(() => db.query("select delete_staff($1)", [victim]));
  await db.exec(
    `reset role;update profiles set active=false where id='${admin}'`,
  );
  await act(admin);
  await assert.rejects(() => db.query("select delete_staff($1)", [victim]));
  await db.exec(
    `reset role;update profiles set active=true where id='${admin}'`,
  );
  await act(admin);
  await assert.rejects(() => db.query("select delete_staff($1)", [admin]));
  await assert.rejects(() =>
    db.query("select delete_staff($1)", [
      "00000000-0000-4000-8000-000000000087",
    ]),
  );
  await db.query("select set_team_role($1,'admin')", [victim]);
  await assert.rejects(() => db.query("select delete_staff($1)", [victim]));
  await db.query("select set_team_role($1,'staff')", [victim]);
  await db.exec(`reset role;select start_email_onboarding('${victim}','00000000-0000-4000-8000-000000000086','proof@example.test','${"a".repeat(64)}');
    create function reject_removal_audit() returns trigger language plpgsql as $$begin if new.text like 'حذفت من فريق العمل:%' then raise exception 'audit failure';end if;return new;end$$;
    create trigger reject_removal_audit before insert on activities for each row execute function reject_removal_audit();`);
  await act(admin);
  await assert.rejects(() => db.query("select delete_staff($1)", [victim]));
  await db.exec("reset role");
  const rolledBack = await db.query<{ active: boolean; deleted_at: null }>(
    "select active,deleted_at from profiles where id=$1",
    [victim],
  );
  assert.equal(rolledBack.rows[0].active, true);
  assert.equal(rolledBack.rows[0].deleted_at, null);
  assert.equal(
    (
      await db.query(
        "select * from email_onboarding_challenges where user_id=$1",
        [victim],
      )
    ).rows.length,
    1,
  );
  await db.exec(
    "drop trigger reject_removal_audit on activities;drop function reject_removal_audit()",
  );
  await act(admin);
  await db.query("select delete_staff($1)", [victim]);
  await db.query("select delete_staff($1)", [victim]);
  const loaded = await db.query<{
    result: {
      data: {
        profiles: { id: string }[];
        orders: { id: string; createdBy: string }[];
        payments: { orderId: string; createdBy: string }[];
        expenses: { title: string; createdBy: string }[];
        activities: { user: string }[];
      };
    };
  }>("select load_app() result");
  const data = loaded.rows[0].result.data;
  assert.ok(!data.profiles.some((p) => p.id === victim));
  assert.equal(
    data.orders.find((o) => o.id === sale)!.createdBy,
    "موظفة محفوظة",
  );
  assert.equal(
    data.payments.find((p) => p.orderId === sale)!.createdBy,
    "موظفة محفوظة",
  );
  assert.equal(
    data.expenses.find((e) => e.title === "مصروف محفوظ")!.createdBy,
    "موظفة محفوظة",
  );
  assert.ok(data.activities.some((a) => a.user === "موظفة محفوظة"));
  await assert.rejects(() =>
    command("staff", { id: victim, active: true, permissions: { add: true } }),
  );
  await assert.rejects(() =>
    db.query("select set_team_role($1,'admin')", [victim]),
  );
  await act(victim);
  await assert.rejects(() => db.query("select load_app()"));
  await assert.rejects(() =>
    command("customer", { name: "ممنوع", phone: "967777777777" }),
  );
  await db.exec("reset role");
  assert.equal(
    (await db.query("select * from auth.users where id=$1", [victim])).rows
      .length,
    1,
  );
  assert.equal(
    (
      await db.query(
        "select * from email_onboarding_challenges where user_id=$1",
        [victim],
      )
    ).rows.length,
    0,
  );
  const audit = await db.query(
    "select * from activities where text like 'حذفت من فريق العمل:%'",
  );
  assert.equal(audit.rows.length, 1);
});

test("multi-product pricing and initial receipt are atomic, owned, confirmed, and editable without losing payment locks", async () => {
  await db.exec("reset role");
  const path = `${admin}/88888888-8888-4888-8888-888888888888.jpg`;
  await db.query(
    "insert into media_archive(path,caption,status,file_id,file_unique_id,bot_id,mime_type,storage_purged) values($1,'receipt','sent','FILE_RECEIPT','unique','123456789','image/jpeg',true)",
    [path],
  );
  await act(admin);
  const id = "88888888-8888-4888-8888-888888888881";
  const items = [
    { name: "ألماس 23", details: "", quantity: 2, unitPrice: 12.35 },
    { name: "جوال", details: "256 GB — ذهبي", quantity: 1, unitPrice: 100 },
  ];
  const payload = {
    id,
    customerId: customer,
    departmentId: department,
    items,
    pricingMode: "per_item",
    total: 124.7,
    currency: "SAR",
    status: "pending",
    paymentMethod: "deposit",
    initialPaid: 20,
    initialReceipt: path,
  };
  await command("order", payload);
  const loaded = (
    await db.query<{
      data: {
        orders: {
          id: string;
          items: unknown;
          quantity: number;
          pricingMode: string;
          total: number;
        }[];
        payments: { orderId: string; receipt: string }[];
      };
    }>("select (load_app()->'data') data")
  ).rows[0].data;
  const sale = loaded.orders.find((o) => o.id === id)!;
  assert.deepEqual(sale.items, items);
  assert.equal(sale.quantity, 3);
  assert.equal(sale.pricingMode, "per_item");
  assert.equal(sale.total, 124.7);
  assert.equal(loaded.payments.find((p) => p.orderId === id)?.receipt, path);
  const edit = { ...payload, details: "", batch: "", cost: 40 };
  await assert.rejects(() => command("editOrder", { ...edit, total: 125 }));
  await assert.rejects(() =>
    command("editOrder", { ...edit, currency: "USD" }),
  );
  await assert.rejects(() =>
    command("editOrder", {
      ...edit,
      items: [{ name: "أقل من المدفوع", quantity: 1, unitPrice: 10 }],
      total: 10,
    }),
  );
  const { items: ignored, ...oldEdit } = edit;
  void ignored;
  await assert.rejects(() => command("editOrder", oldEdit));
  await assert.rejects(() => command("editOrder", { ...edit, items: null }));
  await command("editOrder", { ...edit, pricingMode: "manual", total: 150 });
  await db.exec("reset role");
  const manual = (
    await db.query<{
      items: { unitPrice: null }[];
      total: string;
      pricing_mode: string;
    }>("select items,total,pricing_mode from orders where id=$1", [id])
  ).rows[0];
  assert.equal(manual.pricing_mode, "manual");
  assert.equal(Number(manual.total), 150);
  assert.ok(manual.items.every((i) => i.unitPrice === null));
  await act(admin);
  for (const overrides of [
    { initialReceipt: `${staff}/88888888-8888-4888-8888-888888888888.jpg` },
    { initialReceipt: `${admin}/99999999-8888-4888-8888-888888888888.jpg` },
    { initialPaid: 0 },
    { paymentMethod: "delivery", initialPaid: 0 },
    { total: 999 },
    { items: [] },
    { items: [{ name: "", quantity: 1, unitPrice: 1 }] },
    { items: [{ name: "bad", quantity: 1.5, unitPrice: 1 }] },
    { items: [{ name: "bad", quantity: 1, unitPrice: 1.001 }] },
    { items: [{ name: "bad", quantity: 1, unitPrice: null }] },
  ]) {
    const badId = crypto.randomUUID();
    await assert.rejects(() =>
      command("order", { ...payload, id: badId, ...overrides }),
    );
    await db.exec("reset role");
    assert.equal(
      (await db.query("select id from orders where id=$1", [badId])).rows
        .length,
      0,
    );
    await act(admin);
  }
  // A receipt can only be used when archive confirmation is complete.
  await db.exec("reset role");
  await db.query("update media_archive set status='pending' where path=$1", [
    path,
  ]);
  await act(admin);
  await assert.rejects(() =>
    command("order", { ...payload, id: crypto.randomUUID() }),
  );
  await db.exec("reset role");
  await db.query("update media_archive set status='sent' where path=$1", [
    path,
  ]);
  const limited = "88888888-8888-4888-8888-888888888882";
  await db.query("insert into auth.users values($1)", [limited]);
  await db.query(
    "insert into profiles(id,name,username,role,permissions) values($1,'إضافة فقط','itemsonly','staff','{\"add\":true,\"payment\":false}')",
    [limited],
  );
  await act(limited);
  await assert.rejects(() =>
    command("order", { ...payload, id: crypto.randomUUID() }),
  );
  await command("order", {
    ...payload,
    id: crypto.randomUUID(),
    pricingMode: "manual",
    total: 90,
    initialPaid: 0,
    initialReceipt: undefined,
  });
});

async function recycleFixture(initialPaid = 30) {
  await act(admin);
  const c = crypto.randomUUID(),
    o = crypto.randomUUID();
  await command("customer", {
    id: c,
    name: "عميل السلة",
    phone: "967777000111",
    city: "عدن",
    tag: "trusted",
  });
  await command("order", {
    id: o,
    customerId: c,
    departmentId: department,
    product: "طلب السلة",
    quantity: 1,
    total: 100,
    cost: 60,
    currency: "SAR",
    status: "pending",
    paymentMethod: "deposit",
    initialPaid,
  });
  const data = (
    await db.query<{ data: import("../src/lib/domain").AppData }>(
      "select load_app()->'data' data",
    )
  ).rows[0].data;
  return { c, o, p: data.payments.find((p) => p.orderId === o)?.id };
}
async function visibleData() {
  await act(admin);
  return (
    await db.query<{ data: import("../src/lib/domain").AppData }>(
      "select load_app()->'data' data",
    )
  ).rows[0].data;
}
test("trash is reversible, financial totals exclude inherited deletions, and legacy deleteOrder is never permanent", async () => {
  const { c, o, p } = await recycleFixture();
  const baseline = totals(await visibleData(), "SAR");
  await command("trash", { kind: "payment", id: p });
  let data = await visibleData();
  assert.ok(!data.payments.some((x) => x.id === p));
  assert.ok(data.trash!.some((x) => x.id === p));
  await command("deleteOrder", { id: o });
  data = await visibleData();
  assert.equal(totals(data, "SAR").sales, baseline.sales - 100);
  assert.equal(totals(data, "SAR").paid, baseline.paid - 30);
  assert.equal(totals(data, "SAR").profit, baseline.profit - 40);
  assert.ok(!data.orders.some((x) => x.id === o));
  assert.ok(data.trash!.some((x) => x.id === o));
  await command("trash", { kind: "customer", id: c });
  await assert.rejects(
    () => command("restore", { kind: "order", id: o }),
    /العميل/,
  );
  await assert.rejects(
    () => command("restore", { kind: "payment", id: p }),
    /العميل/,
  );
  await assert.rejects(() => command("payment", { orderId: o, amount: 1 }));
  await assert.rejects(() => command("status", { id: o, status: "shipping" }));
  await assert.rejects(() =>
    command("customer", {
      id: c,
      name: "تجاوز السلة",
      phone: "967777000111",
      tag: "trusted",
    }),
  );
  await assert.rejects(() =>
    command("order", {
      customerId: c,
      departmentId: department,
      product: "ممنوع",
      quantity: 1,
      total: 5,
      currency: "SAR",
      status: "pending",
      paymentMethod: "delivery",
      initialPaid: 0,
    }),
  );
  await command("restore", { kind: "customer", id: c });
  data = await visibleData();
  assert.ok(!data.orders.some((x) => x.id === o));
  await command("restore", { kind: "order", id: o });
  data = await visibleData();
  assert.ok(data.orders.some((x) => x.id === o));
  assert.ok(!data.payments.some((x) => x.id === p));
  await command("restore", { kind: "payment", id: p });
  data = await visibleData();
  assert.equal(data.payments.find((x) => x.id === p)?.amount, 30);
  assert.ok(!data.trash!.some((x) => [c, o, p].includes(x.id)));
  await command("trash", { kind: "customer", id: c });
  data = await visibleData();
  assert.ok(!data.customers.some((x) => x.id === c));
  assert.ok(!data.orders.some((x) => x.id === o));
  assert.ok(!data.payments.some((x) => x.id === p));
  await command("restore", { kind: "customer", id: c });
  data = await visibleData();
  assert.ok(data.orders.some((x) => x.id === o));
  assert.ok(data.payments.some((x) => x.id === p));
  await db.exec("reset role");
  assert.ok(
    (await db.query("select id from orders where id=$1", [o])).rows.length,
  );
  assert.equal(
    (
      await db.query(
        "select path from media_gc where path like '%trash-fixture%'",
      )
    ).rows.length,
    0,
  );
});
test("payment restore cannot overpay; currency stays locked while deleted payments could be restored", async () => {
  const { o, p } = await recycleFixture(80);
  await command("trash", { kind: "payment", id: p });
  await command("payment", { orderId: o, amount: 40 });
  await assert.rejects(
    () => command("restore", { kind: "payment", id: p }),
    /سيتجاوز/,
  );
  let data = await visibleData();
  assert.equal(
    data.payments
      .filter((x) => x.orderId === o)
      .reduce((s, p) => s + p.amount, 0),
    40,
  );
  const edit = {
    id: o,
    product: "طلب السلة",
    quantity: 1,
    total: 100,
    cost: 60,
    currency: "USD",
  };
  await assert.rejects(() => command("editOrder", edit), /العملة/);
  const recent = data.payments.find((x) => x.orderId === o)!;
  await command("trash", { kind: "payment", id: recent.id });
  await assert.rejects(() => command("editOrder", edit), /العملة/);
  await command("restore", { kind: "payment", id: p });
  data = await visibleData();
  assert.equal(data.payments.find((x) => x.id === p)?.amount, 80);
});
test("purge requires admin, exact confirmation and trash state; parent purge removes descendants, never unrelated records", async () => {
  const { c, o, p } = await recycleFixture();
  await assert.rejects(
    () =>
      command("purge", { kind: "customer", id: c, confirmation: "حذف نهائي" }),
    /ليس في سلة/,
  );
  await command("trash", { kind: "customer", id: c });
  await assert.rejects(() =>
    command("purge", { kind: "customer", id: c, confirmation: "yes" }),
  );
  const before = await visibleData();
  assert.equal(before.trash!.find((x) => x.id === c)?.orderCount, 1);
  assert.equal(before.trash!.find((x) => x.id === c)?.paymentCount, 1);
  await command("purge", {
    kind: "customer",
    id: c,
    confirmation: "حذف نهائي",
  });
  await db.exec("reset role");
  for (const [table, id] of [
    ["customers", c],
    ["orders", o],
    ["payments", p],
  ])
    assert.equal(
      (await db.query(`select id from ${table} where id=$1`, [id!])).rows
        .length,
      0,
    );
  assert.equal(
    (await db.query("select id from orders where id=$1", [order])).rows.length,
    1,
  );
  await act(admin);
  await assert.rejects(() => command("restore", { kind: "customer", id: c }));
});
test("recycle permissions and safe audit deny hidden expenses, forged kinds, non-admin activity/purge and inactive accounts", async () => {
  const { o, p } = await recycleFixture();
  await command("expense", {
    title: "مصروف السلة",
    amount: 5,
    currency: "USD",
  });
  const expense = (await visibleData()).expenses.find(
    (e) => e.title === "مصروف السلة",
  )!;
  await command("trash", { kind: "expense", id: expense.id });
  const protectedAudit = (await visibleData()).activities.find(
    (a) => a.protected,
  )!;
  await assert.rejects(
    () => command("trash", { kind: "activity", id: protectedAudit.id }),
    /حماية/,
  );
  const normalActivity = (await visibleData()).activities.find(
    (a) => !a.protected,
  )!;
  await command("trash", { kind: "activity", id: normalActivity.id });
  await command("restore", { kind: "activity", id: normalActivity.id });
  const actor = crypto.randomUUID();
  await db.exec("reset role");
  await db.query("insert into auth.users values($1)", [actor]);
  await db.query(
    "insert into profiles(id,name,username,role,permissions) values($1,'محدود',$2,'staff','{\"delete\":true,\"payment\":false}')",
    [actor, `trash_${actor.slice(0, 8)}`],
  );
  await act(actor);
  await assert.rejects(() => command("trash", { kind: "payment", id: p }));
  await assert.rejects(() =>
    command("restore", { kind: "expense", id: expense.id }),
  );
  await assert.rejects(() =>
    command("trash", { kind: "activity", id: normalActivity.id }),
  );
  await command("trash", { kind: "order", id: o });
  const permitted = (
    await db.query<{ data: import("../src/lib/domain").AppData }>(
      "select load_app()->'data' data",
    )
  ).rows[0].data;
  assert.ok(permitted.orders.every((x) => x.cost === null));
  assert.ok(
    !permitted.trash!.some(
      (x) =>
        x.kind === "expense" || x.kind === "activity" || x.kind === "payment",
    ),
  );
  await assert.rejects(() =>
    command("purge", { kind: "order", id: o, confirmation: "حذف نهائي" }),
  );
  await assert.rejects(() =>
    command("trash", { kind: "profiles;drop table orders", id: actor }),
  );
  await db.exec("reset role");
  await db.query("update profiles set active=false where id=$1", [actor]);
  await act(actor);
  await assert.rejects(() => db.query("select load_recycle_bin()"));
  await db.exec("reset role;set role anon");
  await assert.rejects(() => db.query("select load_recycle_bin()"));
  await assert.rejects(() =>
    db.query("select recycle_record('trash','order',$1,'')", [o]),
  );
});
test("trash preserves media; hidden paths are unavailable; purge checks archival and queues only unshared attachments", async () => {
  const { o, p } = await recycleFixture();
  const path = `${admin}/${crypto.randomUUID()}.jpg`;
  await db.exec("reset role");
  await db.query(
    "insert into media_archive(path,caption,status,file_id,bot_id) values($1,'trash fixture','sent','TRASH_FILE','123456789')",
    [path],
  );
  await db.query("update orders set image=$1 where id=$2", [path, o]);
  await db.query("update payments set receipt=$1 where id=$2", [path, p!]);
  assert.equal(
    (
      await db.query<{ v: boolean }>("select media_record_available($1,$2) v", [
        path,
        admin,
      ])
    ).rows[0].v,
    true,
  );
  await act(admin);
  await command("trash", { kind: "order", id: o });
  await db.exec("reset role");
  assert.equal(
    (
      await db.query<{ v: boolean }>("select media_record_available($1,$2) v", [
        path,
        admin,
      ])
    ).rows[0].v,
    false,
  );
  assert.equal(
    (await db.query("select path from media_gc where path=$1", [path])).rows
      .length,
    0,
  );
  await db.query("update media_archive set status='pending' where path=$1", [
    path,
  ]);
  await act(admin);
  await assert.rejects(
    () => command("purge", { kind: "order", id: o, confirmation: "حذف نهائي" }),
    /أرشفة/,
  );
  await db.exec("reset role");
  await db.query("update media_archive set status='sent' where path=$1", [
    path,
  ]);
  await act(admin);
  await command("restore", { kind: "order", id: o });
  await db.exec("reset role");
  assert.equal(
    (
      await db.query<{ v: boolean }>("select media_record_available($1,$2) v", [
        path,
        admin,
      ])
    ).rows[0].v,
    true,
  );
  await act(admin);
  const shared = await recycleFixture();
  await db.exec("reset role");
  await db.query("update orders set image=$1 where id=$2", [path, shared.o]);
  await act(admin);
  await command("trash", { kind: "order", id: o });
  await command("purge", { kind: "order", id: o, confirmation: "حذف نهائي" });
  await db.exec("reset role");
  assert.equal(
    (await db.query("select path from media_gc where path=$1", [path])).rows
      .length,
    0,
  );
  await act(admin);
  await command("trash", { kind: "order", id: shared.o });
  await command("purge", {
    kind: "order",
    id: shared.o,
    confirmation: "حذف نهائي",
  });
  await db.exec("reset role");
  assert.equal(
    (await db.query("select path from media_gc where path=$1", [path])).rows
      .length,
    1,
  );
});
test("audit write failure rolls back trash/restore/purge and every descendant atomically", async () => {
  const { c, o } = await recycleFixture();
  async function rejectAudit() {
    await db.exec(
      "reset role;create function reject_recycle() returns trigger language plpgsql as $$begin if new.is_recycle_audit then raise exception 'audit failed';end if;return new;end$$;create trigger reject_recycle before insert on activities for each row execute function reject_recycle();",
    );
    await act(admin);
  }
  async function allowAudit() {
    await db.exec(
      "reset role;drop trigger reject_recycle on activities;drop function reject_recycle();",
    );
    await act(admin);
  }
  await rejectAudit();
  await assert.rejects(() => command("trash", { kind: "customer", id: c }));
  await allowAudit();
  assert.ok((await visibleData()).orders.some((x) => x.id === o));
  await command("trash", { kind: "customer", id: c });
  await rejectAudit();
  await assert.rejects(() => command("restore", { kind: "customer", id: c }));
  await assert.rejects(() =>
    command("purge", { kind: "customer", id: c, confirmation: "حذف نهائي" }),
  );
  await allowAudit();
  assert.ok((await visibleData()).trash!.some((x) => x.id === c));
  await db.exec("reset role");
  assert.equal(
    (await db.query("select id from orders where id=$1", [o])).rows.length,
    1,
  );
});

async function photoArchive(
  owner = admin,
  status = "sent",
  purpose = "attachment",
) {
  const path = `${owner}/${crypto.randomUUID()}.jpg`;
  await db.exec("reset role");
  await db.query(
    "insert into media_archive(path,caption,status,file_id,bot_id,mime_type,purpose,storage_purged) values($1,'item photo',$2,'TEST_ITEM_FILE','123456789','image/jpeg',$3,true)",
    [path, status, purpose],
  );
  await act(admin);
  return path;
}
function photoEdit(
  id: string,
  images: (string | undefined)[],
  version: number | undefined = 1,
) {
  return {
    id,
    items: images.map((image, i) => ({
      name: `منتج ${i + 1}`,
      details: "",
      quantity: 1,
      unitPrice: null,
      ...(image ? { image } : {}),
    })),
    pricingMode: "manual",
    itemImagesVersion: version as number | undefined,
    total: 100,
    currency: "SAR",
  };
}
test("independent item photos survive loading and staff edits; unconfirmed, foreign and legacy-client writes fail atomically", async () => {
  const { o } = await recycleFixture(0);
  const first = await photoArchive(),
    second = await photoArchive(),
    foreign = await photoArchive(staff),
    pending = await photoArchive(admin, "pending"),
    invoice = await photoArchive(admin, "sent", "invoice");
  for (const image of [pending, foreign, invoice, "https://evil.test/x.jpg"])
    await assert.rejects(() => command("editOrder", photoEdit(o, [image])));
  await command("editOrder", photoEdit(o, [first, second]));
  let data = await visibleData();
  assert.equal(data.itemImagesReady, true);
  assert.deepEqual(
    data.orders.find((x) => x.id === o)!.items!.map((i) => i.image),
    [first, second],
  );
  // Explicitly remove the capability marker (default arguments use 1).
  const oldClient = photoEdit(o, [undefined]);
  oldClient.itemImagesVersion = undefined;
  await assert.rejects(() => command("editOrder", oldClient), /حدّثي الصفحة/);
  await db.exec(
    `reset role;update profiles set active=true, permissions='{"add":true}' where id='${staff}'`,
  );
  await act(staff);
  await command("editOrder", photoEdit(o, [second, first]));
  data = await visibleData();
  assert.deepEqual(
    data.orders.find((x) => x.id === o)!.items!.map((i) => i.image),
    [second, first],
  );
  await act(staff);
  const notOnOrder = await photoArchive();
  await act(staff);
  await assert.rejects(() => command("editOrder", photoEdit(o, [notOnOrder])));
  await act(admin);
  await command("editOrder", photoEdit(o, [second]));
  await db.exec("reset role");
  assert.equal(
    (await db.query("select path from media_gc where path=$1", [first])).rows
      .length,
    1,
  );
  assert.equal(
    (await db.query("select path from media_gc where path=$1", [second])).rows
      .length,
    0,
  );
});
test("item image references stay protected in trash and shared records; purge queues only the final reference", async () => {
  const { o } = await recycleFixture(0),
    other = await recycleFixture(0),
    path = await photoArchive();
  await command("editOrder", photoEdit(o, [path]));
  await command("editOrder", photoEdit(other.o, [path]));
  await command("trash", { kind: "order", id: o });
  await db.exec("reset role");
  assert.equal(
    (await db.query<{ v: boolean }>("select media_path_in_use($1) v", [path]))
      .rows[0].v,
    true,
  );
  // The other live order still makes the media available.
  assert.equal(
    (
      await db.query<{ v: boolean }>("select media_record_available($1,$2) v", [
        path,
        admin,
      ])
    ).rows[0].v,
    true,
  );
  await act(admin);
  await command("purge", { kind: "order", id: o, confirmation: "حذف نهائي" });
  await db.exec("reset role");
  assert.equal(
    (await db.query("select path from media_gc where path=$1", [path])).rows
      .length,
    0,
  );
  await act(admin);
  await command("trash", { kind: "order", id: other.o });
  await db.exec("reset role");
  assert.equal(
    (
      await db.query<{ v: boolean }>("select media_record_available($1,$2) v", [
        path,
        admin,
      ])
    ).rows[0].v,
    false,
  );
  await act(admin);
  await command("restore", { kind: "order", id: other.o });
  assert.equal(
    (await visibleData()).orders.find((x) => x.id === other.o)!.items![0].image,
    path,
  );
  await command("trash", { kind: "order", id: other.o });
  await command("purge", {
    kind: "order",
    id: other.o,
    confirmation: "حذف نهائي",
  });
  await db.exec("reset role");
  assert.equal(
    (await db.query<{ v: boolean }>("select media_path_in_use($1) v", [path]))
      .rows[0].v,
    false,
  );
  assert.equal(
    (await db.query("select path from media_gc where path=$1", [path])).rows
      .length,
    1,
  );
});
test("settled-order image cleanup clears every product photo without deleting product details", async () => {
  const { o } = await recycleFixture(0),
    a = await photoArchive(),
    b = await photoArchive();
  await command("editOrder", photoEdit(o, [a, b]));
  await assert.rejects(() => command("deleteImage", { id: o }), /السداد/);
  await command("payment", { orderId: o, amount: 100 });
  await command("deleteImage", { id: o });
  const row = (await visibleData()).orders.find((x) => x.id === o)!;
  assert.equal(row.items!.length, 2);
  assert.ok(row.items!.every((i) => !i.image));
  await db.exec("reset role");
  assert.equal(
    (
      await db.query("select path from media_gc where path=any($1::text[])", [
        [a, b],
      ])
    ).rows.length,
    2,
  );
});

test("deleted staff usernames can be reused case-insensitively without reviving old identities or reassigning history", async () => {
  const oldId = "00000000-0000-4000-8000-000000000088";
  const newId = crypto.randomUUID(),
    laterId = crypto.randomUUID(),
    blockedId = crypto.randomUUID();
  await db.exec("reset role");
  const before = (
    await db.query<{ name: string; deleted_at: string; active: boolean }>(
      "select name,deleted_at,active from profiles where id=$1",
      [oldId],
    )
  ).rows[0];
  assert.ok(before.deleted_at);
  assert.equal(before.active, false);
  await db.query("insert into auth.users(id) values($1),($2),($3)", [
    newId,
    laterId,
    blockedId,
  ]);
  await db.query(
    "insert into profiles(id,name,username,permissions) values($1,'موظفة جديدة','REMOVED','{\"add\":true}')",
    [newId],
  );
  await assert.rejects(
    () =>
      db.query(
        "insert into profiles(id,name,username) values($1,'تعارض','removed')",
        [blockedId],
      ),
    /unique/i,
  );
  // Disabling does not release a username.
  await db.query("update profiles set active=false where id=$1", [newId]);
  await assert.rejects(
    () =>
      db.query(
        "insert into profiles(id,name,username) values($1,'تعارض','Removed')",
        [blockedId],
      ),
    /unique/i,
  );
  await act(admin);
  await db.query("select delete_staff($1)", [newId]);
  await db.exec("reset role");
  await db.query(
    "insert into profiles(id,name,username,permissions) values($1,'موظفة ثالثة','removed','{\"add\":true}')",
    [laterId],
  );
  const history = (
    await db.query<{ name: string; deleted_at: string; active: boolean }>(
      "select name,deleted_at,active from profiles where id=$1",
      [oldId],
    )
  ).rows[0];
  assert.deepEqual(history, before);
  assert.equal(
    (
      await db.query<{ created_by: string }>(
        "select created_by from orders where id='00000000-0000-4000-8000-000000000089'",
      )
    ).rows[0].created_by,
    oldId,
  );
  assert.equal(
    (
      await db.query("select id from auth.users where id=any($1::uuid[])", [
        [oldId, newId, laterId],
      ])
    ).rows.length,
    3,
  );
  assert.deepEqual(
    (
      await db.query(
        "select id from profiles where lower(username)='removed' and deleted_at is null",
      )
    ).rows,
    [{ id: laterId }],
  );
  for (const id of [oldId, newId]) {
    await act(id);
    await assert.rejects(() => db.query("select load_app()"));
  }
  await act(laterId);
  const loaded = (
    await db.query<{ data: import("../src/lib/domain").AppData }>(
      "select load_app()->'data' data",
    )
  ).rows[0].data;
  assert.ok(loaded.profiles.some((p) => p.id === laterId));
  assert.ok(!loaded.profiles.some((p) => p.id === oldId || p.id === newId));
  assert.equal(
    loaded.orders.find((o) => o.id === "00000000-0000-4000-8000-000000000089")!
      .createdBy,
    "موظفة محفوظة",
  );
});
