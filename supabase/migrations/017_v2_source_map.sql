begin;
-- P11: source-of-truth tracking and backup records.
-- Implements B01 (per-order source map) and B25 (verified backups, no silent
-- revert to legacy JSON). Additive only; no legacy table is touched.

create table public.v2_source_map (
  order_id uuid primary key references public.orders(id),
  source text not null check(source in ('legacy-json','v2')),
  source_hash text not null check(source_hash ~ '^[0-9a-f]{64}$'),
  mapped_at timestamptz not null default now(),
  line_keys jsonb not null default '[]'::jsonb,
  constraint v2_source_map_line_keys_array check(jsonb_typeof(line_keys) = 'array')
);

-- A completed switch to v2 is recorded once; reverting to legacy JSON after
-- new v2 work requires an explicit reconciliation row.
create table public.v2_source_switches (
  id uuid primary key default gen_random_uuid(),
  from_source text not null check(from_source in ('legacy-json','v2')),
  to_source text not null check(to_source in ('legacy-json','v2')),
  v2_operations_since integer not null default 0 check(v2_operations_since >= 0),
  reconciliation_by uuid references public.profiles(id),
  reconciliation_note text,
  switched_at timestamptz not null default now(),
  switched_by uuid not null references public.profiles(id),
  -- reverting to legacy with new ops demands a documented reconciliation
  constraint v2_switch_reconciliation check(
    to_source <> 'legacy-json' or v2_operations_since = 0 or (
      reconciliation_by is not null
      and length(trim(coalesce(reconciliation_note,''))) >= 10
    )
  )
);

create table public.v2_backups (
  id uuid primary key default gen_random_uuid(),
  format text not null check(format = 'asoom-v2-backup-1'),
  content_sha256 text not null check(content_sha256 ~ '^[0-9a-f]{64}$'),
  legacy_preserved boolean not null default true,
  section_manifest jsonb not null default '[]'::jsonb,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

-- Backup records are immutable evidence.
create function public.v2_backup_immutable() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  raise exception 'سجل النسخ الاحتياطي غير قابل للتعديل أو الحذف';
end $$;
create trigger v2_backup_immutable before update or delete on public.v2_backups
  for each row execute function public.v2_backup_immutable();

revoke all on function public.v2_backup_immutable() from public,anon,authenticated;

alter table public.v2_source_map enable row level security;
alter table public.v2_source_switches enable row level security;
alter table public.v2_backups enable row level security;

create policy v2_source_map_service on public.v2_source_map for all to service_role using(true) with check(true);
create policy v2_source_switches_service on public.v2_source_switches for all to service_role using(true) with check(true);
create policy v2_backups_service on public.v2_backups for all to service_role using(true) with check(true);

create index v2_source_switches_at_idx on public.v2_source_switches(switched_at);

commit;
