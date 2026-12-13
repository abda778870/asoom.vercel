-- Additive only. REVIEW/OFFLINE TEST before production; never replay legacy migrations.
begin;
set local lock_timeout='5s';
alter table asoom_operations.intake_uploads add column image_hash text check(image_hash is null or image_hash ~ '^[a-f0-9]{16}$');
alter table asoom_operations.intake_uploads add column archive_attempts integer not null default 0;
alter table asoom_operations.intake_uploads add column archive_next_at timestamptz not null default now();
create index intake_uploads_archive_due on asoom_operations.intake_uploads(archive_next_at) where ready=true and (original is not null or thumbnail is not null);
create table asoom_operations.smart_notification_state(id text primary key,body jsonb not null);
create table asoom_operations.smart_notification_outbox(id text primary key,body jsonb not null,state text not null default 'pending' check(state in ('pending','sending','sent','uncertain','cancelled')),message_id bigint,created_at timestamptz not null default now());
alter table asoom_operations.smart_notification_state enable row level security;
alter table asoom_operations.smart_notification_outbox enable row level security;
revoke all on asoom_operations.smart_notification_state,asoom_operations.smart_notification_outbox from public,anon,authenticated;
grant select,insert,update on asoom_operations.smart_notification_state,asoom_operations.smart_notification_outbox to service_role;
insert into asoom_operations.smart_notification_state values('__config','{"enabled":false}');
commit;
