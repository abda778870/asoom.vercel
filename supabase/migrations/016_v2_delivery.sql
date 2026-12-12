begin;
-- P10: parcels, staged progression, QR evidence and deliveries.
-- Implements B02 (parcel separation) and B18 (partial delivery, QR proof).
-- Additive only.

create table public.v2_parcels (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  parcel_key text not null check(length(trim(parcel_key)) between 1 and 200),
  quantity integer not null check(quantity between 1 and 10000),
  stage text not null default 'received'
    check(stage in ('received','preparing','purchased','in-parcel','delivered')),
  delivered_quantity integer not null default 0 check(delivered_quantity >= 0),
  damaged_quantity integer not null default 0 check(damaged_quantity >= 0),
  missing_quantity integer not null default 0 check(missing_quantity >= 0),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(order_id, parcel_key),
  constraint v2_parcel_accounting check(
    delivered_quantity + damaged_quantity + missing_quantity <= quantity
  )
);

create table public.v2_parcel_tokens (
  token text primary key check(length(trim(token)) between 8 and 200),
  parcel_id uuid not null references public.v2_parcels(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Scans are append-only evidence: staff and time recorded, tokens one-shot.
create table public.v2_parcel_scans (
  id uuid primary key default gen_random_uuid(),
  token text not null references public.v2_parcel_tokens(token),
  parcel_id uuid not null references public.v2_parcels(id),
  staff_id uuid not null references public.profiles(id),
  scanned_at timestamptz not null default now(),
  constraint v2_parcel_scan_single unique(token)
);

create table public.v2_parcel_deliveries (
  id uuid primary key default gen_random_uuid(),
  parcel_id uuid not null references public.v2_parcels(id),
  delivered_quantity integer not null default 0 check(delivered_quantity >= 0),
  damaged_quantity integer not null default 0 check(damaged_quantity >= 0),
  missing_quantity integer not null default 0 check(missing_quantity >= 0),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now()
);

create table public.v2_parcel_corrections (
  id uuid primary key default gen_random_uuid(),
  parcel_id uuid not null references public.v2_parcels(id),
  quantity integer not null check(quantity >= 1),
  reason text not null check(length(trim(reason)) between 10 and 500),
  corrected_by uuid not null references public.profiles(id),
  corrected_at timestamptz not null default now()
);

-- Strict forward-only stage transitions, enforced in the database.
create function public.v2_parcel_stage_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare from_pos int; to_pos int;
begin
  if old.stage = new.stage then return new; end if;
  select case old.stage
    when 'received' then 0 when 'preparing' then 1 when 'purchased' then 2
    when 'in-parcel' then 3 when 'delivered' then 4 end into from_pos;
  select case new.stage
    when 'received' then 0 when 'preparing' then 1 when 'purchased' then 2
    when 'in-parcel' then 3 when 'delivered' then 4 end into to_pos;
  if to_pos <> from_pos + 1 then
    raise exception 'انتقال مرحلة طرد غير صالح';
  end if;
  return new;
end $$;
create trigger v2_parcel_stage_guard before update on public.v2_parcels
  for each row execute function public.v2_parcel_stage_guard();

-- Applying a delivery row accumulates counters and refuses overflow.
create function public.v2_apply_delivery() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare p public.v2_parcels;
begin
  select * into p from public.v2_parcels where id = new.parcel_id for update;
  if not found then raise exception 'الطرد غير موجود'; end if;
  if p.delivered_quantity + new.delivered_quantity
     + p.damaged_quantity + new.damaged_quantity
     + p.missing_quantity + new.missing_quantity > p.quantity then
    raise exception 'التسليم يتجاوز كمية الطرد';
  end if;
  update public.v2_parcels
    set delivered_quantity = delivered_quantity + new.delivered_quantity,
        damaged_quantity = damaged_quantity + new.damaged_quantity,
        missing_quantity = missing_quantity + new.missing_quantity
    where id = new.parcel_id;
  return new;
end $$;
create trigger v2_apply_delivery after insert on public.v2_parcel_deliveries
  for each row execute function public.v2_apply_delivery();

-- Corrections reduce delivered quantity only, never reopen the parcel.
create function public.v2_apply_correction() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare p public.v2_parcels;
begin
  select * into p from public.v2_parcels where id = new.parcel_id for update;
  if not found then raise exception 'الطرد غير موجود'; end if;
  if new.quantity > p.delivered_quantity then
    raise exception 'التصحيح يتجاوز الكمية المسلّمة';
  end if;
  update public.v2_parcels set delivered_quantity = delivered_quantity - new.quantity
    where id = new.parcel_id;
  return new;
end $$;
create trigger v2_apply_correction after insert on public.v2_parcel_corrections
  for each row execute function public.v2_apply_correction();

revoke all on function public.v2_parcel_stage_guard(), public.v2_apply_delivery(), public.v2_apply_correction() from public,anon,authenticated;

alter table public.v2_parcels enable row level security;
alter table public.v2_parcel_tokens enable row level security;
alter table public.v2_parcel_scans enable row level security;
alter table public.v2_parcel_deliveries enable row level security;
alter table public.v2_parcel_corrections enable row level security;

create policy v2_parcels_service on public.v2_parcels for all to service_role using(true) with check(true);
create policy v2_parcel_tokens_service on public.v2_parcel_tokens for all to service_role using(true) with check(true);
create policy v2_parcel_scans_service on public.v2_parcel_scans for all to service_role using(true) with check(true);
create policy v2_parcel_deliveries_service on public.v2_parcel_deliveries for all to service_role using(true) with check(true);
create policy v2_parcel_corrections_service on public.v2_parcel_corrections for all to service_role using(true) with check(true);

create index v2_parcels_order_idx on public.v2_parcels(order_id);
create index v2_parcel_scans_parcel_idx on public.v2_parcel_scans(parcel_id);
create index v2_parcel_deliveries_parcel_idx on public.v2_parcel_deliveries(parcel_id);

commit;
