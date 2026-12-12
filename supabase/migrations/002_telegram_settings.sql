begin;
-- Application/server service-role only. Never expose encrypted credentials via load_app().
create table if not exists public.integration_settings (
  id text primary key check (id = 'telegram'),
  encrypted_value text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  verified_at timestamptz
);
alter table public.integration_settings enable row level security;
revoke all on public.integration_settings from public, anon, authenticated;
grant select, insert, update, delete on public.integration_settings to service_role;
commit;
