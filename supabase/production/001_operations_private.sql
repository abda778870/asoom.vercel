-- Apply THIS reviewed additive migration only; do not replay legacy SQL or unrelated prototype migrations.
-- Original public/auth/storage data and Telegram configuration are not changed by this migration.
begin;
set local lock_timeout='5s';
set local statement_timeout='20s';
do $migration$
declare before_state jsonb; after_state jsonb; names text[]:=array['public.customers','public.orders','public.payments','public.profiles','auth.users','public.media_archive','public.integration_settings','public.departments','public.activities','public.expenses']; table_name text; count_rows bigint; fingerprint text;
begin
 if to_regnamespace('asoom_operations') is not null then raise exception 'Operations schema already exists; review version instead of replacing it';end if;
 -- Short shared locks make the in-transaction preservation comparison meaningful under real traffic.
 lock table public.customers,public.orders,public.payments,public.profiles,auth.users,public.media_archive,public.integration_settings,public.departments,public.activities,public.expenses in share mode;
 before_state:='{}'::jsonb;
 foreach table_name in array names loop
  execute format('select count(*),md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb)::text) from %s t',table_name) into count_rows,fingerprint;
  before_state:=before_state||jsonb_build_object(table_name,jsonb_build_object('rows',count_rows,'fingerprint',fingerprint));
 end loop;
 create schema asoom_operations;
 revoke all on schema asoom_operations from public,anon,authenticated;
 grant usage on schema asoom_operations to service_role;
 create table asoom_operations.runtime_version(version integer primary key check(version=1),format text not null,installed_at timestamptz not null default now(),preservation_check jsonb not null);
 create table asoom_operations.workspace(id integer primary key check(id=1),body jsonb not null check(jsonb_typeof(body)='object' and body->'data'='{"orders":[],"customers":[],"departments":[],"payments":[],"expenses":[],"activities":[],"profiles":[]}'::jsonb));
 insert into asoom_operations.workspace values(1,'{"revision":1,"data":{"orders":[],"customers":[],"departments":[],"payments":[],"expenses":[],"activities":[],"profiles":[]},"flows":{},"grants":[]}'::jsonb);
 create table asoom_operations.commands(key text primary key,actor text not null,fingerprint text not null,result jsonb not null);
 create table asoom_operations.audit(seq bigserial primary key,actor text not null,action text not null,target text not null,at timestamptz not null default now());
 create table asoom_operations.private_media(path text primary key,actor text not null,bytes bytea not null);
 create table asoom_operations.customer_sessions(token_hash text primary key,csrf text not null,order_id text not null,expires_at bigint not null);
 create table asoom_operations.intake_requests(id text primary key,customer_id text not null,state text not null default 'draft',created_at timestamptz default now(),submitted_at timestamptz);
 create table asoom_operations.intake_invites(token_hash text primary key,request_id text not null references asoom_operations.intake_requests,used boolean not null default false,expires_at bigint not null);
 create table asoom_operations.intake_sessions(token_hash text primary key,csrf text not null,request_id text not null references asoom_operations.intake_requests,expires_at bigint not null);
 create table asoom_operations.intake_items(seq bigserial unique,id text not null,request_id text not null references asoom_operations.intake_requests,body jsonb not null,pricing jsonb,order_id text,processed_quantity integer not null default 0,primary key(request_id,id));
 create table asoom_operations.intake_allocations(request_id text not null,item_id text not null,order_id text not null,quantity integer not null,primary key(request_id,item_id,order_id));
 create table asoom_operations.intake_uploads(id text not null,request_id text not null references asoom_operations.intake_requests,fingerprint text not null,total integer not null,mime text,ready boolean not null default false,original bytea,thumbnail bytea,primary key(request_id,id));
 create table asoom_operations.intake_chunks(request_id text not null,upload_id text not null,idx integer not null,digest text not null,bytes bytea not null,primary key(request_id,upload_id,idx),foreign key(request_id,upload_id) references asoom_operations.intake_uploads(request_id,id));
 create table asoom_operations.operation_jobs(id text primary key,order_id text not null,next_at bigint not null,interval_minutes integer not null,timezone text not null,enabled boolean not null default true,by_actor text not null);
 create table asoom_operations.operation_runs(id text primary key,job_id text not null,due_at bigint not null,artifact jsonb not null,outbox jsonb not null,created_at timestamptz default now(),unique(job_id,due_at));
 revoke all on all tables in schema asoom_operations from public,anon,authenticated;
 revoke all on all sequences in schema asoom_operations from public,anon,authenticated;
 grant select,insert,update,delete on all tables in schema asoom_operations to service_role;
 grant usage,select on all sequences in schema asoom_operations to service_role;
 -- No staff login/password/session table exists here: staff must use ORIGINAL Supabase Auth.
 foreach table_name in array array['runtime_version','workspace','commands','audit','private_media','customer_sessions','intake_requests','intake_invites','intake_sessions','intake_items','intake_allocations','intake_uploads','intake_chunks','operation_jobs','operation_runs'] loop
  execute format('alter table asoom_operations.%I enable row level security',table_name);
 end loop;
 after_state:='{}'::jsonb;
 foreach table_name in array names loop
  execute format('select count(*),md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb)::text) from %s t',table_name) into count_rows,fingerprint;
  after_state:=after_state||jsonb_build_object(table_name,jsonb_build_object('rows',count_rows,'fingerprint',fingerprint));
 end loop;
 if before_state is distinct from after_state then raise exception 'Original data changed; migration rolled back';end if;
 insert into asoom_operations.runtime_version(version,format,preservation_check) values(1,'ASOOM-ORIGINAL-OPERATIONS-INERT',jsonb_build_object('before',before_state,'after',after_state,'equal',true));
end
$migration$;
create function asoom_operations.audit_locked() returns trigger language plpgsql set search_path=pg_catalog as $$begin raise exception 'Immutable operations audit';end$$;
revoke all on function asoom_operations.audit_locked() from public,anon,authenticated;
create trigger audit_locked before update or delete on asoom_operations.audit for each row execute function asoom_operations.audit_locked();
commit;
