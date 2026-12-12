begin;
-- P12: durable outbox for V2 events. Implements B19.
-- Additive only. The existing Telegram archive/outbox is untouched.

create table public.v2_outbox (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check(length(trim(event_type)) between 1 and 120),
  dedupe_key text not null check(length(trim(dedupe_key)) between 1 and 200),
  payload jsonb not null default '{}'::jsonb,
  state text not null default 'pending'
    check(state in ('pending','sent','failed')),
  attempts integer not null default 0 check(attempts >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(dedupe_key)
);

-- Terminal-failure guard: once a row is 'sent', it cannot be reset; a row may
-- only move pending -> sent/failed. This preserves the no-repay invariant.
create function public.v2_outbox_transition_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if old.state = 'sent' and new.state <> 'sent' then
    raise exception 'لا يمكن إعادة حدث مُرسل إلى قائمة الانتظار';
  end if;
  return new;
end $$;
create trigger v2_outbox_transition_guard before update on public.v2_outbox
  for each row execute function public.v2_outbox_transition_guard();

alter table public.v2_outbox enable row level security;
create policy v2_outbox_service on public.v2_outbox for all to service_role using(true) with check(true);

create index v2_outbox_state_idx on public.v2_outbox(state);
create index v2_outbox_type_idx on public.v2_outbox(event_type);

revoke all on function public.v2_outbox_transition_guard() from public,anon,authenticated;

commit;
