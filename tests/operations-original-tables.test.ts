import test from "node:test";
import sharp from "sharp";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
import { archiveLinkImage } from "../src/lib/operations/link-image";
import { confirmedCustomerImage } from "../src/lib/operations/customer-image";
import {
  archiveIntakeUpload,
  retryIntakeArchives,
} from "../src/lib/operations/intake-archive";
import { executeEngine, legacyCommand } from "../src/lib/operations/service";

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
      /INVOICE_NET_VIEW_MISMATCH/,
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
    await f.db.query("update public.orders set total=101 where id=$1", [
      f.order,
    ]);
    const b = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    assert.notEqual(a.revision, b.revision);
    assert.deepEqual(b.originalConflicts, [f.order]);
    const originalBeforeMetadata = await readOriginalAppData(f.base);
    await f.canonical.transaction(async (tx) => {
      const state = (
        await tx.query<{ body: State }>(
          "select body from workspace where id=1 for update",
        )
      ).rows[0].body;
      state.intelligence = {
        version: 1,
        policies: {
          global: {
            currency: "SAR",
            method: "markup",
            profitBps: 2000,
            shipping: "0",
            fee: "0",
            minimumProfit: "0",
            roundTo: "0.01",
            rates: { SAR: "1" },
          },
        },
        library: {},
      };
      state.purchaseJourneys = {
        [f.actor.id]: {
          version: 1,
          currentId: "",
          visited: {},
          at: new Date().toISOString(),
        },
      };
      state.revision++;
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(state),
      ]);
    });
    assert.deepEqual(await readOriginalAppData(f.base), originalBeforeMetadata);
    const metadata = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    assert.equal(metadata.intelligence?.version, 1);
    assert.equal(metadata.purchaseJourneys?.[f.actor.id].version, 1);
    assert.deepEqual(metadata.originalConflicts, [f.order]);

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

async function installNetContract(f: Awaited<ReturnType<typeof fixture>>) {
  // Test-only no-op for the PostgreSQL advisory lock unavailable in embedded WASM.
  await f.db.exec(
    "create or replace function public.pg_advisory_xact_lock(bigint) returns void language sql as $$select$$;",
  );
  let sql = readFileSync(
    "supabase/production/002_invoice_projection.sql",
    "utf8",
  );
  sql = sql.replaceAll(
    "pg_advisory_xact_lock(731904822)",
    "public.pg_advisory_xact_lock(731904822)",
  );
  await f.db.exec(sql);
}
async function engine(
  f: Awaited<ReturnType<typeof fixture>>,
  actionId: string,
  values: Record<string, string>,
  section: import("../src/lib/operations-ui").EngineSection = "invoices",
) {
  return f.canonical.transaction(async (tx) => {
    const state = (
      await tx.query<{ body: State }>(
        "select body from workspace where id=1 for update",
      )
    ).rows[0].body;
    executeEngine(state, f.actor, {
      orderId: f.order,
      section,
      actionId,
      values,
      revision: String(state.revision),
    });
    await tx.query("update workspace set body=$1 where id=1", [
      JSON.stringify(state),
    ]);
  });
}
test("approved net invoice preserves original gross checks, drives original load_app and caps original payments", async () => {
  const f = await fixture();
  try {
    await installNetContract(f);
    await engine(f, "invoice.price", { basisPoints: "1000" });
    assert.equal(
      (
        await f.db.query<{ total: string }>(
          "select total from public.orders where id=$1",
          [f.order],
        )
      ).rows[0].total,
      "100.00",
    );
    await engine(f, "invoice.approve", {
      reason: "Reviewed ten percent discount",
    });
    await f.db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      f.actor.id,
    ]);
    const app = (
      await f.db.query<{
        body: { data: { orders: { id: string; total: number }[] } };
      }>("select public.load_app() body")
    ).rows[0].body;
    assert.equal(app.data.orders.find((o) => o.id === f.order)?.total, 90);
    assert.equal(
      (
        await f.db.query<{ reason: string }>(
          "select reason from invoice_projection",
        )
      ).rows[0].reason,
      "Reviewed ten percent discount",
    );
    await assert.rejects(
      () =>
        f.db.query(
          "insert into public.payments(order_id,amount,created_by) values($1,71,$2)",
          [f.order, f.actor.id],
        ),
      /PAYMENT_EXCEEDS_INVOICE_NET/,
    );
    await f.db.query(
      "insert into public.payments(order_id,amount,created_by) values($1,70,$2)",
      [f.order, f.actor.id],
    );
    await assert.rejects(
      () =>
        f.db.query("update public.orders set total=90 where id=$1", [f.order]),
      /APPROVED_INVOICE_COMMERCIAL_FIELDS_LOCKED/,
    );
    await assert.rejects(
      () => f.db.exec("update invoice_projection set reason='changed'"),
      /Immutable/,
    );
    await assert.rejects(
      () => f.db.exec("delete from invoice_projection"),
      /Immutable/,
    );
  } finally {
    await f.db.close();
  }
});
test("zero approval keeps positive original gross and item-sum constraints; existing receipts block discount below paid", async () => {
  const f = await fixture();
  try {
    await installNetContract(f);
    await engine(f, "invoice.price", { basisPoints: "10000" });
    await assert.rejects(
      () => engine(f, "invoice.approve", { reason: "No refund reviewed yet" }),
      /PAID_EXCEEDS_NET/,
    );
    assert.equal(
      (await f.db.query("select * from invoice_projection")).rows.length,
      0,
    );
    // Synthetic test data only: remove the receipt before exercising a genuinely unpaid zero invoice.
    await f.db.query("delete from public.payments where order_id=$1", [
      f.order,
    ]);
    await assert.rejects(() => engine(f, "invoice.approve", { reason: "" }));
    await engine(f, "invoice.approve", {
      reason: "Admin approved complimentary invoice",
    });
    assert.equal(
      Number(
        (
          await f.db.query<{ n: string }>(
            "select asoom_operations.invoice_total($1) n",
            [f.order],
          )
        ).rows[0].n,
      ),
      0,
    );
    await assert.rejects(
      () =>
        f.db.query(
          "insert into public.payments(order_id,amount,created_by) values($1,1,$2)",
          [f.order, f.actor.id],
        ),
      /PAYMENT_EXCEEDS_INVOICE_NET/,
    );
    assert.equal(
      Number(
        (
          await f.db.query<{ total: string }>(
            "select total from public.orders where id=$1",
            [f.order],
          )
        ).rows[0].total,
      ),
      100,
    );
    await assert.rejects(
      () =>
        f.db.query("update public.orders set total=0 where id=$1", [f.trashed]),
      (e) => (e as { code: string }).code === "23514",
    );
  } finally {
    await f.db.close();
  }
});

test("Telegram confirms exact original bytes and separate derivative before adoption; durable retries do not resend", async () => {
  const f = await fixture();
  try {
    await f.db.exec(
      readFileSync("supabase/production/003_intake_archive.sql", "utf8"),
    );

    await f.db.exec(
      readFileSync("supabase/production/004_smart_assistance.sql", "utf8"),
    );
    const req = randomUUID(),
      upload = randomUUID(),
      original = await sharp({
        create: { width: 12, height: 8, channels: 3, background: "red" },
      })
        .png()
        .toBuffer(),
      thumbnail = await sharp(original).jpeg().toBuffer();
    await f.db.query(
      "insert into intake_requests(id,customer_id,state) values($1,$2,'submitted')",
      [req, f.customer],
    );
    await f.db.query(
      "insert into intake_uploads(id,request_id,fingerprint,total,mime,ready,original,thumbnail) values($1,$2,$3,$4,'image/png',true,$5,$6)",
      [
        upload,
        req,
        createHash("sha256").update(original).digest("hex"),
        original.length,
        original,
        thumbnail,
      ],
    );
    const sent: Buffer[] = [];
    const connection = { token: "123456:" + "a".repeat(30), chatId: "-123456" };
    let failDerivative = true;
    let failReadback = true;
    const archivedBytes = new Map<string, Buffer>();
    const transport = (async (_url, init) => {
      const url = String(_url);
      if (url.includes("/getFile")) {
        const id = String((init?.body as FormData).get("file_id"));
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              file_path: `documents/${id}`,
              file_size: archivedBytes.get(id)?.length,
            },
          }),
        );
      }
      if (url.includes("/file/bot")) {
        if (failReadback) return new Response("unavailable", { status: 503 });
        return new Response(
          new Uint8Array(archivedBytes.get(url.split("/").pop()!)!),
        );
      }
      const doc = (init?.body as FormData).get("document") as File;
      const bytes = Buffer.from(await doc.arrayBuffer());
      sent.push(bytes);
      if (sent.length === 2 && failDerivative)
        return new Response(JSON.stringify({ ok: false }), { status: 502 });
      archivedBytes.set("FILE_ID_" + sent.length, bytes);
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: sent.length,
            document: {
              file_id: "FILE_ID_" + sent.length,
              file_unique_id: "UNIQUE_" + sent.length,
              file_size: bytes.length,
            },
          },
        }),
      );
    }) as typeof fetch;
    await assert.rejects(() =>
      archiveIntakeUpload(f.base, req, upload, f.actor, connection, transport),
    );
    const partial = (
      await f.db.query<{
        original_archive_path: string;
        archived_path: string;
      }>("select original_archive_path,archived_path from intake_uploads")
    ).rows[0];
    assert.ok(partial.original_archive_path);
    assert.equal(partial.archived_path, null);
    assert.deepEqual(sent[0], original);
    assert.deepEqual(sent[1], thumbnail);
    failDerivative = false;
    await assert.rejects(
      () =>
        archiveIntakeUpload(
          f.base,
          req,
          upload,
          f.actor,
          connection,
          transport,
        ),
      /MEDIA_UNAVAILABLE/,
    );
    assert.equal(
      sent.length,
      3,
      "Both references remain durable when readback fails",
    );
    const retained = (
      await f.db.query<{ original: Uint8Array; thumbnail: Uint8Array }>(
        "select original,thumbnail from intake_uploads where id=$1",
        [upload],
      )
    ).rows[0];
    assert.deepEqual(Buffer.from(retained.original), original);
    assert.deepEqual(Buffer.from(retained.thumbnail), thumbnail);
    failReadback = false;
    const originalRemote = archivedBytes.get("FILE_ID_1")!;
    archivedBytes.set("FILE_ID_1", Buffer.alloc(originalRemote.length, 1));
    await assert.rejects(
      () =>
        archiveIntakeUpload(
          f.base,
          req,
          upload,
          f.actor,
          connection,
          transport,
        ),
      /READBACK_CHECKSUM_MISMATCH/,
    );
    assert.equal(
      (
        await f.db.query(
          "select id from intake_uploads where id=$1 and original is not null and thumbnail is not null",
          [upload],
        )
      ).rows.length,
      1,
    );
    assert.equal(
      sent.length,
      3,
      "A checksum failure must not resend confirmed documents",
    );
    archivedBytes.set("FILE_ID_1", originalRemote);
    const path = await archiveIntakeUpload(
      f.base,
      req,
      upload,
      f.actor,
      connection,
      transport,
    );
    assert.match(path, /\.jpg$/);
    assert.deepEqual(sent[2], thumbnail);
    assert.equal(
      await archiveIntakeUpload(
        f.base,
        req,
        upload,
        f.actor,
        connection,
        transport,
      ),
      path,
    );
    assert.equal(sent.length, 3);
    const rows = (
      await f.db.query<{ mime_type: string; status: string }>(
        "select mime_type,status from public.media_archive where path=any($1)",
        [[partial.original_archive_path, path]],
      )
    ).rows;
    assert.deepEqual(rows.map((r) => r.mime_type).sort(), [
      "image/jpeg",
      "image/png",
    ]);
    assert.ok(rows.every((r) => r.status === "sent"));
    const cleared = (
      await f.db.query<{
        original: Uint8Array | null;
        thumbnail: Uint8Array | null;
        image_hash: string;
      }>(
        "select original,thumbnail,image_hash from intake_uploads where id=$1",
        [upload],
      )
    ).rows[0];
    assert.equal(cleared.original, null);
    assert.equal(cleared.thumbnail, null);
    assert.match(cleared.image_hash, /^[a-f0-9]{16}$/);
    const readback = (async (u: unknown) =>
      String(u).includes("/getFile")
        ? new Response(
            JSON.stringify({
              ok: true,
              result: {
                file_path: "documents/file.jpg",
                file_size: thumbnail.length,
              },
            }),
          )
        : new Response(thumbnail)) as typeof fetch;
    const image = await confirmedCustomerImage(
      f.base,
      path,
      connection,
      readback,
    );
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), thumbnail);
    await assert.rejects(
      () =>
        confirmedCustomerImage(
          f.base,
          path,
          { ...connection, token: "999999:" + "a".repeat(30) },
          readback,
        ),
      /UNCONFIRMED/,
    );
    const abandoned = randomUUID();
    await f.db.query(
      "insert into intake_uploads(id,request_id,fingerprint,total,mime,ready,original,thumbnail) values($1,$2,$3,$4,'image/png',true,$5,$6)",
      [
        abandoned,
        req,
        createHash("sha256").update(original).digest("hex"),
        original.length,
        original,
        thumbnail,
      ],
    );
    const retried = await retryIntakeArchives(f.base, connection, transport);
    assert.deepEqual(retried, { processed: 1, confirmed: 1 });
    assert.equal(
      (
        await f.db.query(
          "select id from intake_uploads where id=$1 and original is null and thumbnail is null",
          [abandoned],
        )
      ).rows.length,
      1,
    );
    const sentBeforeCorruption = sent.length;
    await f.db.query("update intake_uploads set original=$1", [
      Buffer.from("corrupt"),
    ]);
    await assert.rejects(
      () =>
        archiveIntakeUpload(
          f.base,
          req,
          upload,
          f.actor,
          connection,
          transport,
        ),
      /CHECKSUM/,
    );
    assert.equal(sent.length, sentBeforeCorruption);
  } finally {
    await f.db.close();
  }
});

test("per-item discount freezes net line allocations without rewriting gross unit prices; excess is a separate liability", async () => {
  const f = await fixture();
  try {
    await installNetContract(f);
    await f.db.query(
      "update public.orders set items=$2::jsonb,pricing_mode='per_item',quantity=3,total=100 where id=$1",
      [
        f.order,
        JSON.stringify([
          { name: "first", quantity: 1, unitPrice: 40, details: "" },
          { name: "second", quantity: 2, unitPrice: 30, details: "" },
        ]),
      ],
    );
    await engine(f, "invoice.price", { basisPoints: "1000" });
    await engine(f, "invoice.approve", { reason: "Reviewed net allocation" });
    await f.canonical.transaction(async (tx) => {
      const state = (
        await tx.query<{ body: State }>(
          "select body from workspace where id=1 for update",
        )
      ).rows[0].body;
      legacyCommand(state, f.actor, "payment", {
        orderId: f.order,
        amount: 100,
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
    assert.equal(
      state.data.payments.reduce((sum, p) => sum + p.amount, 0),
      90,
    );
    assert.equal(state.flows[f.order].excessMinor, "3000");
    assert.equal(state.receiptApplications?.[0].receivedMinor, "10000");
    assert.equal(state.receiptApplications?.[0].appliedMinor, "7000");
    assert.equal(state.data.orders.find((o) => o.id === f.order)?.total, 90);
    const original = (
      await f.db.query<{ total: string; items: { unitPrice: number }[] }>(
        "select total,items from public.orders where id=$1",
        [f.order],
      )
    ).rows[0];
    assert.equal(Number(original.total), 100);
    assert.deepEqual(
      original.items.map((i) => i.unitPrice),
      [40, 30],
    );
    await assert.rejects(
      () =>
        f.db.query("update public.orders set total=99 where id=$1", [f.order]),
      /LOCKED/,
    );
    await f.db.query(
      "update public.orders set batch='safe operational update',status='shipping' where id=$1",
      [f.order],
    );
    const refreshed = (
      await f.canonical.query<{ body: State }>(
        "select body from workspace where id=1",
      )
    ).rows[0].body;
    assert.deepEqual(refreshed.originalConflicts, []);
    assert.equal(
      refreshed.data.orders.find((o) => o.id === f.order)?.status,
      "shipping",
    );
    await f.canonical.transaction(async (tx) => {
      const current = (
        await tx.query<{ body: State }>(
          "select body from workspace where id=1 for update",
        )
      ).rows[0].body;
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(current),
      ]);
    });
    await f.db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      f.actor.id,
    ]);
    const loaded = (
      await f.db.query<{ body: { data: import("../src/lib/domain").AppData } }>(
        "select public.load_app() body",
      )
    ).rows[0].body;
    const invoice = loaded.data.invoices?.[f.order];
    assert.ok(invoice);
    assert.equal(invoice.order.cost, undefined);
    const { frozenInvoiceDocument } =
      await import("../src/lib/operations/frozen-invoice-document");
    const doc = frozenInvoiceDocument(invoice, loaded.data.payments);
    assert.equal(doc.total, 90);
    assert.equal(doc.paid, 90);
    assert.equal(doc.due, 0);
    assert.equal(
      doc.rows.reduce((n, r) => n + (r.amount || 0), 0),
      90,
    );
    assert.equal(doc.rows[0].unitPrice, 40);
  } finally {
    await f.db.close();
  }
});

test("original canonical pricing integrates product-then-invoice discounts, excludes shipping, and freezes all policies", async () => {
  const f = await fixture();
  try {
    await installNetContract(f);
    await f.db.query(
      "update public.orders set items=$2::jsonb,pricing_mode='per_item',quantity=4,total=100 where id=$1",
      [
        f.order,
        JSON.stringify([
          { name: "منتج أ", details: "", quantity: 1, unitPrice: 40 },
          { name: "منتج ب", details: "", quantity: 2, unitPrice: 25 },
          { name: "الشحن", details: "", quantity: 1, unitPrice: 10 },
        ]),
      ],
    );
    const read = async () =>
      (
        await f.canonical.query<{ body: State }>(
          "select body from workspace where id=1",
        )
      ).rows[0].body;
    let state = await read();
    const lines = state.flows[f.order].lines;
    await engine(f, "invoice.line:" + lines[0].lineId, {
      feeClass: "product",
      discountKind: "percent",
      discountValue: "25",
    });
    await engine(f, "invoice.line:" + lines[2].lineId, {
      feeClass: "shipping",
      discountKind: "none",
      discountValue: "0",
    });
    await engine(f, "invoice.price", {
      discountKind: "percent",
      discountValue: "10",
    });
    state = await read();
    const price = state.flows[f.order].price;
    assert.equal(price.lineDiscountTotal.minor, "1000");
    assert.equal(price.invoiceDiscountTotal.minor, "800");
    assert.equal(price.netTotal.minor, "8200");
    assert.equal(price.lines[2].net.minor, "1000");
    assert.equal(price.lines[2].invoiceDiscountShare.minor, "0");
    assert.equal(
      Number(
        (
          await f.db.query<{ total: string }>(
            "select total from public.orders where id=$1",
            [f.order],
          )
        ).rows[0].total,
      ),
      100,
    );
    await engine(f, "invoice.approve", {
      reason: "مراجعة الخصم البندي ثم خصم الفاتورة والشحن المستثنى",
    });
    await assert.rejects(() =>
      engine(f, "invoice.line:" + lines[0].lineId, {
        feeClass: "product",
        discountKind: "none",
        discountValue: "0",
      }),
    );
    const frozen = (await read()).flows[f.order];
    assert.equal(frozen.price.netTotal.minor, "8200");
    assert.equal(frozen.document?.order.total, 82);
    const imageId = randomUUID(),
      imagePath = f.order + "/" + randomUUID() + ".jpg";
    await f.db.query(
      "insert into public.media_archive(path,caption,status,attempts,file_id,file_unique_id,message_id,chat_id,bot_id,storage_purged,mime_type,purpose)values($1,'synthetic proof','sent',1,'synthetic_file','synthetic_unique',1,'-1','123456',true,'image/jpeg','attachment')",
      [imagePath],
    );
    const transferId = await f.canonical.transaction(async (tx) => {
      const current = (
        await tx.query<{ body: State }>(
          "select body from workspace where id=1 for update",
        )
      ).rows[0].body;
      current.flows[f.order].proofImages = {
        [imageId]: {
          path: imagePath,
          originalPath: f.order + "/" + randomUUID() + ".png",
          sha256: "a".repeat(64),
          at: new Date().toISOString(),
        },
      };
      const { submitCustomerProof } =
        await import("../src/lib/operations/service");
      submitCustomerProof(current, f.order, f.actor, {
        provider: "synthetic",
        account: "synthetic",
        reference: "proof-canonical",
        amount: "20",
        proofImageId: imageId,
      });
      assert.equal(
        current.data.payments.length,
        1,
        "image/transfer submission preserves only the historical payment",
      );
      await tx.query("update workspace set body=$1 where id=1", [
        JSON.stringify(current),
      ]);
      return current.flows[f.order].transfers[0].id;
    });
    await engine(f, "transfer.approve:" + transferId, {}, "transfers");
    const payment = (
      await f.db.query<{ receipt: string; amount: string }>(
        "select receipt,amount from public.payments where id=$1",
        [transferId],
      )
    ).rows[0];
    assert.equal(payment.receipt, imagePath);
    assert.equal(Number(payment.amount), 20);
    assert.equal(
      (
        await f.db.query<{ available: boolean }>(
          "select public.media_record_available($1,$2) available",
          [imagePath, f.actor.id],
        )
      ).rows[0].available,
      true,
      "confirmed proof remains accessible through original authorized media system",
    );
  } finally {
    await f.db.close();
  }
});

test("public supplier image uses scoped intake, confirms original/display in existing Telegram before byte cleanup, never replaces a customer image", async () => {
  const f = await fixture();
  try {
    await f.db.exec(
      readFileSync("supabase/production/003_intake_archive.sql", "utf8"),
    );
    await f.db.exec(
      readFileSync("supabase/production/004_smart_assistance.sql", "utf8"),
    );
    const requestId = randomUUID(),
      itemId = randomUUID(),
      bytes = await sharp({
        create: { width: 12, height: 12, channels: 3, background: "blue" },
      })
        .png()
        .toBuffer();
    await f.db.query(
      "insert into intake_requests(id,customer_id) values($1,$2)",
      [requestId, f.customer],
    );
    await f.db.query(
      "insert into intake_items(id,request_id,body) values($1,$2,$3)",
      [
        itemId,
        requestId,
        JSON.stringify({
          name: "منتج رابط",
          url: "https://ar.shein.com/Dress-p-12345.html",
          quantity: 1,
        }),
      ],
    );
    let documents = 0;
    const storedDocuments = new Map<string, Uint8Array>();
    const transport = (async (u, init) => {
      if (String(u).includes("/getFile")) {
        const id = String((init!.body as FormData).get("file_id"));
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              file_path: `documents/${id}`,
              file_size: storedDocuments.get(id)?.length,
            },
          }),
        );
      }
      if (String(u).includes("/file/bot"))
        return new Response(
          new Uint8Array(storedDocuments.get(String(u).split("/").pop()!)!),
        );
      if (String(u).startsWith("https://img.ltwebstatic.com/"))
        return new Response(bytes, {
          headers: { "content-type": "image/png" },
        });
      const file = (init!.body as FormData).get("document") as File;
      documents++;
      storedDocuments.set(
        "FILE_" + documents,
        new Uint8Array(await file.arrayBuffer()),
      );
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: 100 + documents,
            document: {
              file_id: "FILE_" + documents,
              file_unique_id: "UNIQUE_" + documents,
              file_size: file.size,
            },
          },
        }),
      );
    }) as typeof fetch;
    const connection = { token: "123456:" + "a".repeat(30), chatId: "-123456" };
    const result = await archiveLinkImage(
      f.base,
      requestId,
      itemId,
      "https://img.ltwebstatic.com/product.png",
      connection,
      transport,
    );
    assert.equal(documents, 2);
    const upload = (
      await f.db.query<{
        original: Uint8Array | null;
        thumbnail: Uint8Array | null;
        image_hash: string;
      }>(
        "select original,thumbnail,image_hash from intake_uploads where id=$1",
        [result.uploadId],
      )
    ).rows[0];
    assert.equal(upload.original, null);
    assert.equal(upload.thumbnail, null);
    assert.equal(upload.image_hash, result.imageHash);
    const again = await archiveLinkImage(
      f.base,
      requestId,
      itemId,
      "https://img.ltwebstatic.com/other.png",
      connection,
      transport,
    );
    assert.equal(again.uploadId, result.uploadId);
    assert.equal(documents, 2);
    assert.equal(
      (
        await f.db.query("select id from intake_uploads where request_id=$1", [
          requestId,
        ])
      ).rows.length,
      1,
    );
  } finally {
    await f.db.close();
  }
});
