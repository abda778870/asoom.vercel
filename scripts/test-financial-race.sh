#!/usr/bin/env bash
# Local-only, disposable Unix socket. Requires PostgreSQL 17 binaries on PATH.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
unset PGHOST PGPORT PGSERVICE PGDATABASE PGOPTIONS PGPASSWORD PGUSER PGHOSTADDR
work=$(mktemp -d /tmp/asoom-race.XXXXXXXX)
trap 'pg_ctl -D "$work/data" -m fast stop >/dev/null && rm -rf -- "$work"' EXIT
initdb --no-locale --encoding=UTF8 -D "$work/data" -U postgres --auth-local=trust --auth-host=reject >/dev/null
pg_ctl -D "$work/data" -l "$work/server.log" -o "-k $work -c listen_addresses='' -c unix_socket_permissions=0700" start
node --input-type=module - "$work" <<'JS'
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync,readdirSync} from "node:fs";
import pg from "pg";
const host=process.argv[2];
assert.match(host,/^\/tmp\/asoom-race\.[A-Za-z0-9]{8}$/);
const clients=[0,1].map(()=>new pg.Client({host,user:"postgres",database:"postgres"}));
const [a,b]=clients;
const actor=randomUUID(),order=randomUUID(),customer=randomUUID();
try {
 await Promise.all(clients.map(c=>c.connect()));
 await a.query(`create role anon;create role authenticated;create role service_role;
 create schema auth;create schema storage;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select '${actor}'::uuid$$;
 grant usage on schema auth to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);`);
 for(const name of readdirSync("supabase/migrations").filter(n=>n.endsWith(".sql")).sort())
   await a.query(readFileSync("supabase/migrations/"+name,"utf8"));
 for(const file of readdirSync("supabase/production").filter(n=>/^00[1-4]_/.test(n)).sort())await a.query(readFileSync("supabase/production/"+file,"utf8"));
 const migrations=["005_financial_requests","006_role_templates","007_retire_direct_commands","008_scoped_desk","009_intake_contact"].map(name=>readFileSync("supabase/production/"+name+".sql","utf8"));
 // Verify transactional reversal of the exact DDL before testing a complete rollout.
 await a.query("begin");
 for(const sql of migrations)await a.query(sql.replace(/^begin;$/m,"").replace(/^commit;$/m,""));
 await a.query("rollback");
 const before=await a.query("select to_regclass('public.desk_access') is null and to_regclass('public.financial_requests') is null and to_regclass('public.staff_role_templates') is null and has_function_privilege('authenticated','public.app_command(text,jsonb)','execute') as reverted");
 assert.equal(before.rows[0].reverted,true);
 for(const sql of migrations)await a.query(sql);
 assert.equal((await a.query("select has_column_privilege('service_role','public.desk_access','actor','SELECT') as allowed")).rows[0].allowed,true);
 console.log("PASS: 005–009 transactional rollback and reapply");
 await a.query(`insert into auth.users values('${actor}');
 insert into profiles(id,name,username,role) values('${actor}','test','tester','admin');
 insert into customers(id,name,phone) values('${customer}','test','123456789');
 insert into orders(id,customer_id,department_id,product,quantity,total,currency,payment_method,created_by)
 select '${order}','${customer}',id,'test',1,100,'SAR','deposit','${actor}' from departments limit 1;`);
 await Promise.all(clients.map(c=>c.query("set role authenticated")));
 const pay=(c,requestId,amount)=>c.query("select financial_command('payment',$1::jsonb) result",[JSON.stringify({orderId:order,requestId,amount})]);
 const id=randomUUID();
 const duplicate=await Promise.all(clients.map(c=>pay(c,id,20)));
 assert.deepEqual(duplicate[0].rows,duplicate[1].rows);
 const race=await Promise.allSettled(clients.map(c=>pay(c,randomUUID(),60)));
 assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
 assert.match(race.find(r=>r.status==="rejected").reason.message,/المتبقي/);
 await a.query("reset role");
 const rows=(await a.query("select count(*)::int n,sum(amount)::int paid from payments")).rows;
 assert.deepEqual(rows,[{n:2,paid:80}]);
 console.log("PASS: two connections, one duplicate, one conflicting payment",rows);
 const staff=randomUUID(),other=randomUUID();
 await a.query(`insert into auth.users values('${staff}');
 insert into profiles(id,name,username,role) values('${staff}','staff','worker','staff');
 insert into customers(id,name,phone) values('${other}','other','987654321');
 insert into orders(customer_id,department_id,product,quantity,total,currency,payment_method,created_by)
 select '${other}',id,'not assigned',1,100,'SAR','deposit','${actor}' from departments limit 1;
 create or replace function auth.uid() returns uuid language sql stable as $$select current_setting('desk.actor')::uuid$$;
 set desk.actor='${actor}';set role authenticated;`);
 await b.query(`set desk.actor='${staff}'`);
 const desk=async(c,op,p={})=>(await c.query("select desk_command($1,$2::jsonb) as r",[op,JSON.stringify(p)])).rows[0].r;
 const config={title:"Intake",actor:staff,version:0,customers:[customer],orders:[],all:false,grants:["intake","view","advance"]};
 await desk(a,"configure",config);
 await assert.rejects(desk(b,"settings"),/FORBIDDEN/);
 await assert.rejects(b.query("select load_app()"),/TASK_ACCOUNT/);
 await assert.rejects(b.query("select * from desk_access"),/permission denied/);
 await assert.rejects(pay(b,randomUUID(),1),/TASK_ACCOUNT/);
 const scoped=await desk(b,"list");
 assert.equal(scoped.tasks.length,1);
 const task=scoped.tasks[0];
 assert.equal(task.id,order);
 for(const k of ["customer","amount","profit","due","cost"])assert.equal(task[k],null);
 await assert.rejects(desk(b,"export",task),/FORBIDDEN/);
 await assert.rejects(desk(b,"advance",{...task,id:randomUUID()}),/FORBIDDEN/);
 await desk(b,"advance",task);
 await assert.rejects(desk(b,"advance",task));
 assert.equal((await desk(b,"list")).tasks.length,0);
 await desk(a,"configure",{...config,version:1,grants:["pricing","finance","view"]});
 const next=(await desk(b,"list")).tasks[0];
 assert.equal(next.stage,"pricing");
 assert.equal(next.due,20);
 await assert.rejects(desk(b,"advance",next),/FORBIDDEN/);
 await a.query("reset role");
 await a.query("insert into asoom_operations.invoice_projection(order_id,currency,gross_minor,net_minor,discount_minor,approved_by,reason,snapshot) values ($1,'SAR',10000,9000,1000,$2,'test',$3)",[order,actor,JSON.stringify({approvedBy:actor,reason:"test",order:{id:order,currency:"SAR",total:90},price:{netTotal:{minor:"9000"}}})]);
 await a.query("set role authenticated");
 await desk(a,"configure",{...config,version:2,grants:["collect","group","finance","view"]});
 const collection=(await desk(b,"list")).tasks[0];
 assert.equal(collection.stage,"collect");
 assert.equal(collection.due,10);
 await pay(a,randomUUID(),10);
 const grouped=(await desk(b,"list")).tasks[0];
 assert.equal(grouped.stage,"group");assert.equal(grouped.due,0);
 console.log("PASS: approved net invoice routes to collection, confirmed payment routes to purchasing");
 console.log("PASS: isolated staff scope, data masking, stale handoff and role changes");
} finally {await Promise.all(clients.map(c=>c.end()))}
JS
