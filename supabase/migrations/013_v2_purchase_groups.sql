begin;
-- P07: purchase groups, reservations, allocation ledger and payment exceptions.
-- Implements B10 (purchase only after payment or authorized exception) and
-- B11 (grouped ownership, quantity control, no double purchase).
-- Additive only; no existing table/column/policy is altered.

create table public.v2_purchase_groups (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  payment_status text not null default 'unpaid'
    check(payment_status in ('unpaid','partial','paid','exception-approved')),
  exception_by uuid references public.profiles(id),
  exception_reason text,
  exception_at timestamptz,
  operation_key text not null unique,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  -- exception requires full documented justification; paid cannot also carry one
  constraint v2_group_exception_shape check(
    (payment_status = 'exception-approved') = (
      exception_by is not null and exception_at is not null
      and length(trim(coalesce(exception_reason,''))) between 10 and 500
    )
  )
);

create table public.v2_reservations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.v2_purchase_groups(id) on delete restrict,
  customer_id uuid not null references public.customers(id),
  sku text not null check(length(trim(sku)) between 1 and 200),
  reserved_quantity integer not null check(reserved_quantity between 1 and 10000),
  purchased_quantity integer not null default 0
    check(purchased_quantity between 0 and reserved_quantity),
  state text not null default 'reserved'
    check(state in ('reserved','purchased','released')),
  revision integer not null default 1 check(revision >= 1),
  created_at timestamptz not null default now(),
  -- purchased state must match quantity
  constraint v2_reservation_state_shape check(
    (state = 'purchased') <= (purchased_quantity = reserved_quantity)
  )
);

-- Ownership must not be mixed: reservation customer equals group customer.
create function public.v2_reservation_owner_ok(p_group uuid, p_customer uuid)
returns boolean language sql stable set search_path=public,pg_temp as $$
  select exists(
    select 1 from public.v2_purchase_groups g
    where g.id = p_group and g.customer_id = p_customer
  )
$$;

alter table public.v2_reservations add constraint v2_reservation_owner check(
  public.v2_reservation_owner_ok(group_id, customer_id)
);

-- Allocation ledger: each reservation can be allocated at most once per
-- allocation key, and the total allocated never exceeds what was reserved.
create table public.v2_purchase_allocations (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.v2_reservations(id) on delete restrict,
  allocation_key text not null check(length(trim(allocation_key)) between 1 and 200),
  quantity integer not null check(quantity >= 1),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles(id),
  unique(reservation_id, allocation_key)
);

-- Purchase guard as a DB-enforced function: mirrors assertPurchaseAllowed.
create function public.v2_assert_purchase_allowed(p_group uuid, p_actor uuid)
returns boolean language plpgsql stable set search_path=public,pg_temp as $$
declare g public.v2_purchase_groups;
begin
  select * into g from public.v2_purchase_groups where id = p_group;
  if not found then raise exception 'مجموعة الشراء غير موجودة'; end if;
  if g.payment_status = 'paid' then
    if g.exception_by is not null then raise exception 'استثناء غير صالح لمجموعة مدفوعة'; end if;
    return true;
  end if;
  if g.payment_status = 'exception-approved' then
    if g.exception_by is distinct from p_actor then
      raise exception 'الاستثناء يجب أن يعتمده صاحب الصلاحية نفسه';
    end if;
    return true;
  end if;
  raise exception 'لا يمكن الشراء قبل اكتمال الدفع أو استثناء مصرح';
end $$;

-- Optimistic-concurrency update: rejects stale revisions atomically.
create function public.v2_update_reservation(
  p_id uuid,
  p_expected_revision integer,
  p_new_quantity integer
) returns public.v2_reservations language plpgsql set search_path=public,pg_temp as $$
declare r public.v2_reservations;
begin
  update public.v2_reservations
    set reserved_quantity = p_new_quantity, revision = revision + 1
    where id = p_id and revision = p_expected_revision and state = 'reserved'
      and p_new_quantity >= purchased_quantity
    returning * into r;
  if not found then
    raise exception 'تعديل حجز قديم أو غير قابل للتعديل';
  end if;
  return r;
end $$;

-- Purchase consumes reservation quantity exactly once.
create function public.v2_purchase_reservation(
  p_id uuid,
  p_quantity integer,
  p_expected_revision integer
) returns public.v2_reservations language plpgsql set search_path=public,pg_temp as $$
declare r public.v2_reservations;
begin
  update public.v2_reservations
    set purchased_quantity = purchased_quantity + p_quantity,
        state = case when purchased_quantity + p_quantity = reserved_quantity then 'purchased' else 'reserved' end,
        revision = revision + 1
    where id = p_id and revision = p_expected_revision and state = 'reserved'
      and purchased_quantity + p_quantity <= reserved_quantity
    returning * into r;
  if not found then
    raise exception 'شراء مرفوض: إصدار قديم أو تجاوز الكمية المحجوزة';
  end if;
  return r;
end $$;

-- Allocation insertion guard: totals must not exceed reservation.
create function public.v2_allocation_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare total integer; cap integer;
begin
  select coalesce(sum(quantity),0) into total
    from public.v2_purchase_allocations where reservation_id = new.reservation_id;
  select reserved_quantity into cap from public.v2_reservations where id = new.reservation_id;
  if total + new.quantity > cap then
    raise exception 'التخصيص يتجاوز الكمية المحجوزة';
  end if;
  return new;
end $$;
create trigger v2_allocation_guard
  before insert on public.v2_purchase_allocations
  for each row execute function public.v2_allocation_guard();

revoke all on function public.v2_assert_purchase_allowed(uuid,uuid),
  public.v2_update_reservation(uuid,integer,integer),
  public.v2_purchase_reservation(uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.v2_allocation_guard() from public,anon,authenticated;
revoke all on function public.v2_reservation_owner_ok(uuid,uuid) from public,anon,authenticated;
grant execute on function public.v2_assert_purchase_allowed(uuid,uuid),
  public.v2_update_reservation(uuid,integer,integer),
  public.v2_purchase_reservation(uuid,integer,integer) to service_role;

alter table public.v2_purchase_groups enable row level security;
alter table public.v2_reservations enable row level security;
alter table public.v2_purchase_allocations enable row level security;

create policy v2_purchase_groups_service on public.v2_purchase_groups for all to service_role using(true) with check(true);
create policy v2_reservations_service on public.v2_reservations for all to service_role using(true) with check(true);
create policy v2_purchase_allocations_service on public.v2_purchase_allocations for all to service_role using(true) with check(true);

create index v2_purchase_groups_customer_idx on public.v2_purchase_groups(customer_id);
create index v2_reservations_group_idx on public.v2_reservations(group_id);
create index v2_reservations_sku_idx on public.v2_reservations(sku);
create index v2_purchase_allocations_reservation_idx on public.v2_purchase_allocations(reservation_id);

commit;
