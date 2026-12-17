import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";

test("financial RPC: atomic retries, changed requests, grants and permission revocation", async () => {
  const db = new PGlite();
  const actor = randomUUID(),
    order = randomUUID(),
    customer = randomUUID();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
create schema auth;create schema storage;create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select '${actor}'::uuid$$;
grant usage on schema auth to authenticated;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
    for (const m of readdirSync("supabase/migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort())
      await db.exec(readFileSync("supabase/migrations/" + m, "utf8"));
    await db.exec(
      readFileSync("supabase/production/005_financial_requests.sql", "utf8"),
    );
    await db.exec(`insert into auth.users values('${actor}');
insert into profiles(id,name,username,role) values('${actor}','Test','tester','admin');
insert into customers(id,name,phone) values('${customer}','Test','123456789');
insert into orders(id,customer_id,department_id,product,quantity,total,currency,payment_method,created_by)
select '${order}','${customer}',id,'test',1,100,'SAR','deposit','${actor}' from departments limit 1;
set role authenticated;`);
    await db.exec("reset role");
    await db.exec(
      readFileSync(
        "supabase/production/007_retire_direct_commands.sql",
        "utf8",
      ),
    );
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select app_command('payment','{}')"),
      /permission denied/,
    );
    await assert.rejects(
      db.query("select business_command('payment','{}')"),
      /غير مسموحة/,
    );
    await db.query("select business_command('status',$1::jsonb)", [
      JSON.stringify({ id: order, status: "shipping" }),
    ]);
    const expense = {
      title: "Freight",
      currency: "SAR",
      amount: 1.05,
      requestId: randomUUID(),
    };
    for (let i = 0; i < 2; i++)
      await db.query("select financial_command('expense',$1::jsonb)", [
        JSON.stringify(expense),
      ]);
    await db.exec("reset role");
    assert.equal(
      (await db.query<{ n: number }>("select count(*)::int n from expenses"))
        .rows[0].n,
      1,
    );
    await db.exec("set role authenticated");
    const requestId = randomUUID();
    const send = (amount: number, id = requestId) =>
      db.query("select financial_command('payment',$1::jsonb) as response", [
        JSON.stringify({ amount, requestId: id, orderId: order }),
      ]);
    const [first, again] = await Promise.all([send(20), send(20)]);
    assert.deepEqual(first.rows, again.rows);
    await assert.rejects(send(21), /تغيرت/);
    await assert.rejects(send(0.001, randomUUID()), /مبلغ/);
    await assert.rejects(send(81, randomUUID()));
    await assert.rejects(
      db.query("select * from financial_requests"),
      /permission denied/,
    );
    await db.exec("reset role");
    await db.exec(
      readFileSync("supabase/production/006_role_templates.sql", "utf8"),
    );
    const target = randomUUID();
    await db.exec(`insert into auth.users values('${target}');
    insert into profiles(id,name,username,role,active,permissions) values('${target}','operator','operator','staff',false,'{}');set role authenticated;`);
    const roles = (action: string, payload: object) =>
      db.query<{ list: { id: string }[] }>(
        "select staff_roles($1,$2::jsonb) as list",
        [action, JSON.stringify(payload)],
      );
    const permissions = {
      workAdmin: false,
      add: false,
      delete: false,
      payment: true,
      profit: false,
    };
    await assert.rejects(
      roles("save", {
        name: "bad",
        permissions: { ...permissions, admin: true },
      }),
    );
    const result = await roles("save", { name: "collections", permissions });
    const template = result.rows[0].list[0].id;
    await assert.rejects(
      roles("apply", { template, target: actor, previous: {} }),
    );
    await roles("apply", { template, target, previous: {} });
    await assert.rejects(
      roles("apply", { template, target, previous: {} }),
      /تغيّرت/,
    );
    await assert.rejects(
      db.query("select * from staff_role_templates"),
      /permission denied/,
    );
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query("select active,permissions from profiles where id=$1", [
          target,
        ])
      ).rows,
      [{ active: false, permissions }],
    );
    assert.deepEqual(
      (await db.query("select count(*)::int n from payments")).rows,
      [{ n: 1 }],
    );
    await db.exec(
      "update profiles set role='staff',permissions='{}'; set role authenticated",
    );
    await assert.rejects(send(20), /صلاحية/);
    await assert.rejects(roles("list", {}), /للأدمن/);
    await db.exec("reset role;set role anon");
    await assert.rejects(send(20), /permission denied/);
  } finally {
    await db.close();
  }
});
