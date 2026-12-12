/**
 * P12 DB tests for migration 018_v2_outbox.sql.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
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
});
after(async () => await db.close());

describe("migration 018 applies cleanly", () => {
  it("creates v2_outbox", async () => {
    const r = await db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema='public' and table_name='v2_outbox'`,
    );
    assert.equal(r.rows.length, 1);
  });

  it("deduplicates by dedupe_key", async () => {
    await db.query(
      `insert into public.v2_outbox(event_type,dedupe_key,payload) values('payment.approved','k1','{}'::jsonb)`,
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into public.v2_outbox(event_type,dedupe_key,payload) values('payment.approved','k1','{}'::jsonb)`,
        ),
      /duplicate key|unique/i,
    );
  });

  it("refuses resetting a sent event", async () => {
    await db.query(
      `insert into public.v2_outbox(event_type,dedupe_key,state) values('t','sent-key','sent')`,
    );
    await assert.rejects(
      () => db.query(`update public.v2_outbox set state='pending' where dedupe_key='sent-key'`),
      /لا يمكن إعادة حدث مُرسل/,
    );
  });

  it("allows pending -> failed", async () => {
    await db.query(
      `insert into public.v2_outbox(event_type,dedupe_key) values('t','fail-key')`,
    );
    await assert.doesNotReject(() =>
      db.query(`update public.v2_outbox set state='failed', attempts=5 where dedupe_key='fail-key'`),
    );
  });
});

describe("access control", () => {
  it("denies anon access to the outbox", async () => {
    await db.exec("set role anon");
    await assert.rejects(() => db.query("select * from public.v2_outbox"));
    await db.exec("reset role");
  });
});
