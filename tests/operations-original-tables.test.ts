import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { OperationsDatabase } from "../src/lib/operations/database";
import type { State } from "../src/lib/operations/store";
import { emptyData, type Profile } from "../src/lib/domain";
import {
  hydrateOriginalState,
  readOriginalAppData,
} from "../src/lib/operations/original-data";
import { originalTablesDatabase } from "../src/lib/operations/original-database";
import { legacyCommand } from "../src/lib/operations/service";

async function fixture() {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
    create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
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
  const actor: Profile = {
    id: randomUUID(),
    name: "مالك تجريبي غير حقيقي",
    username: "fixture_owner",
    role: "admin",
    active: true,
    permissions: { add: true, payment: true, delete: true, profit: true },
  };
  const customer = randomUUID(),
    order = randomUUID(),
    trashed = randomUUID();
  await db.query("insert into auth.users values($1)", [actor.id]);
  await db.query(
    "insert into profiles(id,name,username,role,permissions) values($1,$2,$3,$4,$5)",
    [
      actor.id,
      actor.name,
      actor.username,
      actor.role,
      JSON.stringify(actor.permissions),
    ],
  );
  await db.query(
    "insert into customers(id,name,phone,city,tag) values($1,'عميل تجريبي','967777000111','اختبار','trusted')",
    [customer],
  );
  await db.query(
    "insert into orders(id,customer_id,department_id,product,quantity,total,cost,currency,payment_method,created_by) values($1,$2,(select id from departments limit 1),'طلب تجريبي',1,100,null,'SAR','delivery',$3)",
    [order, customer, actor.id],
  );
  await db.query(
    "insert into orders(id,customer_id,department_id,product,quantity,total,cost,currency,payment_method,created_by,deleted_at) values($1,$2,(select id from departments limit 1),'سلة تجريبية',1,50,null,'SAR','delivery',$3,now())",
    [trashed, customer, actor.id],
  );
  await db.query(
    "insert into payments(order_id,amount,created_by) values($1,20,$2)",
    [order, actor.id],
  );
  await db.query(
    "insert into media_archive(path,caption,status,file_id,bot_id,purpose,order_id,storage_purged) values($1,'synthetic archive','sent','SYNTHETIC_FILE_ID','12345','invoice',$2,true)",
    [actor.id + "/" + randomUUID() + ".png", order],
  );
  await db.exec(
    readFileSync("supabase/production/001_operations_private.sql", "utf8"),
  );
  const metadata: State = {
    revision: 1,
    data: structuredClone(emptyData),
    flows: {},
    grants: [],
  };
  await db.exec("set search_path to asoom_operations,public");
  const base: OperationsDatabase = {
    query: (sql, params) => db.query(sql, params),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
    transaction: (work) =>
      db.transaction((tx) =>
        work({
          exec: (sql) => tx.exec(sql),
          query: (sql, params) =>
            sql.includes("pg_advisory_xact_lock")
              ? Promise.resolve({ rows: [] })
              : tx.query(sql, params),
        }),
      ),
  };
  let current: Profile | undefined = actor;
  const canonical = originalTablesDatabase(base, () => current);
  return {
    db,
    base,
    canonical,
    actor,
    customer,
    order,
    trashed,
    metadata,
    setActor: (p: Profile | undefined) => {
      current = p;
    },
  };
}

test("canonical reads preserve existing identities and archive; no preview seeds or invented approvals, stable line IDs", async () => {
  const f = await fixture();
  try {
    const a = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    const b = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    assert.equal(a.data.orders.length, 1);
    assert.equal(a.data.payments[0].amount, 20);
    assert.equal(a.data.orders[0].cost, null);
    assert.equal(a.data.profiles[0].id, f.actor.id);
    assert.deepEqual(a.flows, b.flows);
    assert.equal(a.revision, b.revision);
    assert.equal(a.flows[f.order].approved, false);
    assert.equal((await f.db.query("select * from auth.users")).rows.length, 1);
    assert.equal(
      (await f.db.query("select * from public.orders")).rows.length,
      2,
    );
    assert.equal(
      (
        await f.db.query(
          "select * from public.media_archive where file_id='SYNTHETIC_FILE_ID'",
        )
      ).rows.length,
      1,
    );
  } finally {
    await f.db.close();
  }
});

test("canonical write updates only the selected original row and persists metadata without a copied business dataset", async () => {
  const f = await fixture();
  try {
    await f.canonical.transaction(async (tx) => {
      const state = (
        await tx.query<{ body: State }>(
          "select body from workspace where id=1 for update",
        )
      ).rows[0].body;
      state.data.orders[0].batch = "دفعة اختبار";
      state.revision++;
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(state),
      ]);
    });
    assert.equal(
      (
        await f.db.query<{ batch: string }>(
          "select batch from public.orders where id=$1",
          [f.order],
        )
      ).rows[0].batch,
      "دفعة اختبار",
    );
    const stored = (
      await f.db.query<{ body: State }>(
        "select body from asoom_operations.workspace where id=1",
      )
    ).rows[0].body;
    assert.equal(stored.data.orders.length, 0);
    assert.equal(stored.data.profiles.length, 0);
    assert.ok(stored.originalSources?.[f.order]);
    const again = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    assert.deepEqual(again.originalConflicts, []);
    assert.equal(
      (await f.db.query("select * from public.payments")).rows.length,
      1,
    );
    assert.equal(
      (
        await f.db.query(
          "select * from public.orders where deleted_at is not null",
        )
      ).rows.length,
      1,
    );
  } finally {
    await f.db.close();
  }
});

test("incompatible financial projection rolls back earlier row changes and metadata, rather than bypassing legacy checks", async () => {
  const f = await fixture();
  try {
    const before = await readOriginalAppData(f.base);
    await assert.rejects(
      () =>
        f.canonical.transaction(async (tx) => {
          const state = (
            await tx.query<{ body: State }>(
              "select body from workspace where id=1 for update",
            )
          ).rows[0].body;
          state.data.customers[0].city = "must roll back";
          state.data.orders[0].total = 90;
          await tx.query("update workspace set body=$1 where id=1", [
            JSON.stringify(state),
          ]);
        }),
      /ORIGINAL_FINANCIAL_PROJECTION_REQUIRES_COMPATIBLE_MIGRATION/,
    );
    assert.deepEqual(await readOriginalAppData(f.base), before);
    assert.deepEqual(
      (
        await f.db.query<{ body: State }>(
          "select body from asoom_operations.workspace where id=1",
        )
      ).rows[0].body,
      f.metadata,
    );
  } finally {
    await f.db.close();
  }
});

test("new original orders use the real identity sequence, not max+1, and survive fresh canonical hydration", async () => {
  const f = await fixture();
  try {
    await f.db.query(
      "select setval(pg_get_serial_sequence('public.orders','number'),1100,true)",
    );
    const id = randomUUID();
    await f.canonical.transaction(async (tx) => {
      const state = (
        await tx.query<{ body: State }>(
          "select body from workspace where id=1 for update",
        )
      ).rows[0].body;
      legacyCommand(state, f.actor, "order", {
        id,
        customerId: f.customer,
        departmentId: state.data.departments[0].id,
        pricingMode: "per_item",
        items: [{ name: "منتج اختبار", quantity: 2, unitPrice: 10 }],
        total: 20,
        currency: "SAR",
        cost: null,
        paymentMethod: "delivery",
      });
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(state),
      ]);
    });
    const state = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    assert.equal(state.data.orders.find((o) => o.id === id)?.number, 1101);
    assert.deepEqual(state.originalConflicts, []);
  } finally {
    await f.db.close();
  }
});

test("external original-table edits change revision and are flagged for review instead of overwritten", async () => {
  const f = await fixture();
  try {
    await f.canonical.transaction(async (tx) => {
      const state = (
        await tx.query<{ body: State }>(
          "select body from workspace where id=1 for update",
        )
      ).rows[0].body;
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(state),
      ]);
    });
    const a = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    await f.db.query(
      "update public.orders set batch='external original edit' where id=$1",
      [f.order],
    );
    const b = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    assert.notEqual(a.revision, b.revision);
    assert.deepEqual(b.originalConflicts, [f.order]);
    await assert.rejects(
      () =>
        f.canonical.transaction(async (tx) => {
          const state = (
            await tx.query<{ body: State }>(
              "select body from workspace where id=1 for update",
            )
          ).rows[0].body;
          await tx.query("update workspace set body=$1 where id=1", [
            JSON.stringify(state),
          ]);
        }),
      /ORIGINAL_ORDER_CHANGED_REVIEW_REQUIRED/,
    );
  } finally {
    await f.db.close();
  }
});

test("removing historical rows and changing historical payments is refused atomically; revoked profile cannot use stale rights", async () => {
  const f = await fixture();
  try {
    for (const change of [
      (s: State) => {
        s.data.orders = [];
      },
      (s: State) => {
        s.data.payments[0].amount = 99;
      },
    ]) {
      await assert.rejects(() =>
        f.canonical.transaction(async (tx) => {
          const state = (
            await tx.query<{ body: State }>(
              "select body from workspace where id=1 for update",
            )
          ).rows[0].body;
          change(state);
          await tx.query("update workspace set body=$1 where id=1", [
            JSON.stringify(state),
          ]);
        }),
      );
    }
    await f.db.query("update public.profiles set active=false where id=$1", [
      f.actor.id,
    ]);
    await assert.rejects(
      () => f.canonical.query("select body from workspace where id=1"),
      /ORIGINAL_PROFILE_REFRESH_REQUIRED/,
    );
    assert.equal(
      (
        await f.db.query<{ amount: string }>(
          "select amount from public.payments",
        )
      ).rows[0].amount,
      "20.00",
    );
  } finally {
    await f.db.close();
  }
});

test("read-only hydration never treats a stored workspace dataset as authoritative", () => {
  const metadata: State = {
    revision: 1,
    data: {
      ...structuredClone(emptyData),
      customers: [
        {
          id: "stale",
          name: "stale",
          phone: "967777111000",
          city: "",
          tag: "trusted",
        },
      ],
    },
    flows: {},
    grants: [],
  };
  assert.deepEqual(
    hydrateOriginalState(metadata, structuredClone(emptyData)).data.customers,
    [],
  );
});

test("additive private migration preserves every original row, rejects replacement and keeps browser roles out", async () => {
  const f = await fixture();
  try {
    const result = await f.db.query<{
      preservation_check: { before: unknown; after: unknown; equal: boolean };
    }>(
      "select preservation_check from asoom_operations.runtime_version where version=1",
    );
    assert.equal(result.rows[0].preservation_check.equal, true);
    assert.deepEqual(
      result.rows[0].preservation_check.before,
      result.rows[0].preservation_check.after,
    );
    const before = await readOriginalAppData(f.base);
    await assert.rejects(
      () =>
        f.db.exec(
          readFileSync(
            "supabase/production/001_operations_private.sql",
            "utf8",
          ),
        ),
      /already exists/,
    );
    await f.db.exec("rollback");
    assert.deepEqual(await readOriginalAppData(f.base), before);
    for (const role of ["anon", "authenticated"]) {
      await f.db.exec(`set role ${role}`);
      await assert.rejects(() =>
        f.db.query("select * from asoom_operations.workspace"),
      );
      await f.db.exec("reset role");
    }
    await f.db.query(
      "insert into asoom_operations.audit(actor,action,target) values('fixture','fixture','fixture')",
    );
    await assert.rejects(
      () => f.db.query("update asoom_operations.audit set action='tampered'"),
      /Immutable operations audit/,
    );
    assert.equal(
      (await f.db.query("select * from asoom_operations.audit")).rows.length,
      1,
    );
  } finally {
    await f.db.close();
  }
});

test("unchanged original SQL schema rejects net discounts on gross per-item lines and zero totals; never disable those checks to activate engines", async () => {
  const f = await fixture();
  try {
    const id = randomUUID();
    await f.db.query(
      "insert into public.orders(id,customer_id,department_id,product,quantity,total,currency,payment_method,created_by,items,pricing_mode) values($1,$2,(select id from public.departments limit 1),'fixture',2,20,'SAR','delivery',$3,$4::jsonb,'per_item')",
      [
        id,
        f.customer,
        f.actor.id,
        JSON.stringify([
          { name: "fixture", details: "", quantity: 2, unitPrice: 10 },
        ]),
      ],
    );
    await assert.rejects(
      () => f.db.query("update public.orders set total=18 where id=$1", [id]),
      { code: "23514" },
    );
    await assert.rejects(
      () => f.db.query("update public.orders set total=0 where id=$1", [id]),
      { code: "23514" },
    );
    assert.equal(
      (
        await f.db.query<{ total: string }>(
          "select total from public.orders where id=$1",
          [id],
        )
      ).rows[0].total,
      "20.00",
    );
  } finally {
    await f.db.close();
  }
});
